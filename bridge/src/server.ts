import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ZodError } from 'zod'
import { Assets, maxBytes } from './assets.js'
import type { BatchCreated, Health } from './contract.js'
import { Queue } from './queue.js'
import { HttpError, parseBatch, parsePreset, parseTask, type Uploads } from './schema.js'
import { UpstreamAdapter, type AdapterOptions } from './upstreamAdapter.js'

export interface BridgeOptions extends AdapterOptions {
  dataDir?: string
  inputRoot?: string
}
const textFields = new Set(['type','task_type','prompt','lyrics','model','sample_query','key_scale','time_signature',
  'vocal_language','source_audio_id_or_path','src_audio_path','reference_audio_path'])
async function readBody(req: IncomingMessage) {
  const mime = req.headers['content-type'] ?? ''
  const multipart = /^multipart\/form-data;/i.test(mime)
  if (!multipart && !/^application\/json(?:;|$)/i.test(mime)) throw new HttpError(415, 'Expected JSON or multipart')
  const limit = multipart ? maxBytes : 128 * 1024
  let size = 0
  const parts: Buffer[] = []
  if (Number(req.headers['content-length']) > limit) throw new HttpError(413, 'Body too large')
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new HttpError(413, 'Body too large')
    parts.push(chunk)
  }
  const data = Buffer.concat(parts)
  const uploads: Uploads = {}
  if (!multipart) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
      return { body: JSON.parse(text) as unknown, uploads }
    } catch { throw new HttpError(400, 'Invalid JSON') }
  }
  const body: Record<string, unknown> = Object.create(null)
  let form: FormData
  try { form = await new Response(data, { headers: { 'Content-Type': mime } }).formData() }
  catch { throw new HttpError(400, 'Invalid multipart data') }
  for (const [key, value] of form) {
    if (typeof value !== 'string') {
      if (!['src_audio','reference_audio'].includes(key) || !value.size) throw new HttpError(400, 'Invalid file')
      uploads[key as keyof Uploads] = value
    } else if (textFields.has(key)) body[key] = value
    else {
      try { body[key] = JSON.parse(value) } catch { body[key] = value }
    }
  }
  return { body, uploads }
}

export function createBridge(options: BridgeOptions = {}) {
  const dir = options.dataDir ?? mkdtempSync(join(tmpdir(), 'sonicbox-'))
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(options.dataDir ? join(dir, 'bridge.sqlite') : ':memory:')
  db.exec('CREATE TABLE IF NOT EXISTS presets (id TEXT PRIMARY KEY, preset TEXT NOT NULL)')
  const assets = new Assets(db, dir, options.inputRoot)
  const adapter = new UpstreamAdapter(assets, options)
  const queue = new Queue(db, adapter)
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const json = (data: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data))
    }
    const { origin } = req.headers
    const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i
    if (!local.test(req.headers.host ?? '')) throw new HttpError(403, 'Local connections only')
    if (origin) {
      if (!/^https?:\/\//i.test(origin) || !local.test(origin.replace(/^https?:\/\//i,''))) throw new HttpError(403, 'Origin not allowed')
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const method = req.method
    if (method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Headers': 'Content-Type, Last-Event-ID, Range',
        'Access-Control-Allow-Methods': 'GET, HEAD, POST, DELETE, OPTIONS' }).end()
      return
    }
    const path = (req.url ?? '').split('?')[0].replace(/^\/api\/bridge\//, '/api/').replace(/\/$/,'')
    if (path === '/api/health' && method === 'GET') {
      return json({ status: 'ok', upstream: adapter.mode, queue: queue.metrics() } satisfies Health)
    }
    if (path === '/api/presets') {
      if (method === 'GET') return json(db.prepare('SELECT preset FROM presets ORDER BY rowid').all().map(r => JSON.parse(String(r.preset))))
      if (method === 'POST') {
        const preset = { id: randomUUID(), ...parsePreset((await readBody(req)).body) }
        db.prepare('INSERT INTO presets VALUES (?, ?)').run(preset.id, JSON.stringify(preset))
        return json(preset, 201)
      }
    }
    const preset = /^\/api\/presets\/([^/]+)$/.exec(path)
    if (preset && method === 'DELETE') {
      if (!db.prepare('DELETE FROM presets WHERE id = ?').run(preset[1]).changes) throw new HttpError(404, 'Preset not found')
      res.writeHead(204).end()
      return
    }
    if (path === '/api/batch' && method === 'POST') {
      if (!req.headers['transfer-encoding'] && !Number(req.headers['content-length']))
        throw new HttpError(400, 'Invalid JSON')
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
        throw new HttpError(415, 'Expected JSON')
      const tasks = parseBatch((await readBody(req)).body)
      const jobs = queue.enqueueBatch(tasks)
      return json({ jobs, jobIds: jobs.map(job => job.id) } satisfies BatchCreated, 201)
    }
    if (path === '/api/jobs' && method === 'GET') return json(queue.list())
    if (['/api/jobs','/api/generate','/api/separate'].includes(path) && method === 'POST') {
      const { body, uploads } = await readBody(req)
      const task = parseTask(body, uploads, path === '/api/jobs' ? undefined : path.slice(5))
      return json(queue.enqueue(task), 202)
    }
    const job = /^\/api\/jobs\/([^/]+)(?:\/(cancel|events))?$/.exec(path)
    if (job) {
      const [, id, action] = job
      if (method === 'GET' && !action) return json(queue.find(id).job)
      if (method === 'POST' && action === 'cancel') {
        // Cancellation takes no payload. Never act on a malformed request body.
        if (Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding']) {
          const { body, uploads } = await readBody(req)
          if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length || Object.keys(uploads).length)
            throw new HttpError(400, 'Expected an empty cancellation request')
        }
        return json(queue.cancel(id))
      }
      if (method === 'GET' && action === 'events') return queue.subscribe(id, Number(req.headers['last-event-id']), res)
    }
    const audio = /^\/api\/audio\/([^/]+)$/.exec(path)
    if (audio && (method === 'GET' || method === 'HEAD')) return assets.serve(audio[1], req, res)
    throw new HttpError(404, 'Not found')
  }
  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent || res.destroyed) return res.destroy()
      const bad = error instanceof ZodError
      const status = error instanceof HttpError ? error.status : bad ? 400 : 500
      const message = error instanceof HttpError ? error.message : bad ? 'Invalid request' : 'Bridge error'
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: message }))
    })
  })
  server.once('close', () => {
    queue.stop()
    db.close()
    if (!options.dataDir) rmSync(dir, { force: true, recursive: true })
  })
  return Object.assign(server, { shutdown() { queue.stop(); server.close(); server.closeAllConnections() } })
}
