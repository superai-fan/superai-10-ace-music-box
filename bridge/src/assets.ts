import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { HttpError } from './schema.js'

const types: Record<string, string> = {
  wav: 'audio/wav', flac: 'audio/flac', mp3: 'audio/mpeg', aac: 'audio/aac', opus: 'audio/ogg',
  ogg: 'audio/ogg', m4a: 'audio/mp4', webm: 'audio/webm',
}
export const maxBytes = 256 * 1024 * 1024
export function extension(file: string, fallback = 'wav') {
  const ext = extname(file).slice(1).toLowerCase()
  return Object.hasOwn(types, ext) ? ext : fallback
}

/** Only paths registered here may be served. Client strings never become output paths. */
export class Assets {
  constructor(private db: DatabaseSync, readonly directory: string, private inputRoot?: string) {
    db.exec('CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, ext TEXT NOT NULL)')
  }
  async source(key: string) {
    const row = this.db.prepare('SELECT ext FROM assets WHERE id = ?').get(key)
    if (row) return join(this.directory, `${key}.${row.ext}`)
    if (this.inputRoot) {
      const root = await realpath(this.inputRoot)
      const file = await realpath(resolve(root, key))
      if (file.startsWith(root + sep) && extension(file, '') && (await stat(file)).isFile()) return file
    }
    throw new Error('Unknown audio source')
  }
  async save(ext: string, content: Buffer | string | Response, signal: AbortSignal) {
    if (!Object.hasOwn(types, ext)) throw new Error('Invalid format')
    const id = randomUUID()
    const file = join(this.directory, `${id}.${ext}`)
    try {
      if (typeof content === 'string') await copyFile(content, file)
      else if (Buffer.isBuffer(content)) await writeFile(file, content, { signal })
      else {
        if (!content.ok || !content.body || Number(content.headers.get('content-length')) > maxBytes)
          throw new Error('Audio unavailable')
        const reader = content.body.getReader()
        async function* chunks() {
          let bytes = 0
          try {
            for (;;) {
              const { done, value } = await reader.read()
              if (done) return
              bytes += value.byteLength
              if (bytes > maxBytes) throw new Error('Audio too large')
              yield value
            }
          } finally { await reader.cancel() }
        }
        await pipeline(chunks(), createWriteStream(file), { signal })
      }
      signal.throwIfAborted()
      if (!(await stat(file)).size) throw new Error('Empty audio')
      this.db.prepare('INSERT INTO assets VALUES (?, ?)').run(id, ext)
      return `/api/bridge/audio/${id}`
    } catch (error) {
      await rm(file, { force: true })
      throw error
    }
  }
  async serve(id: string, req: IncomingMessage, res: ServerResponse) {
    const row = this.db.prepare('SELECT ext FROM assets WHERE id = ?').get(id)
    if (!row) throw new HttpError(404, 'Audio not found')
    const ext = String(row.ext)
    const file = join(this.directory, `${id}.${ext}`)
    const { size } = await stat(file)
    const range = req.headers.range
    let start = 0, end = size - 1
    res.setHeader('Accept-Ranges', 'bytes')
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (m) {
        start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
        if (m[1] && m[2]) end = Math.min(end, Number(m[2]))
      }
      if (!m || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
        return
      }
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
    }
    res.writeHead(range ? 206 : 200, { 'Content-Type': types[ext], 'Content-Length': end - start + 1 })
    if (req.method === 'HEAD') res.end()
    else await pipeline(createReadStream(file, { start, end }), res)
  }
}
