import { afterEach, describe, expect, it, vi } from 'vitest'
import { Queue } from '../src/queue.js'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BatchCreated, BridgeJob } from '../src/contract.js'
import { createBridge } from '../src/server.js'

const teardown: Array<() => void | Promise<void>> = []
afterEach(async () => { while (teardown.length) await teardown.pop()!() })
async function listen(server: Server) {
  server.listen({ port: 0, host: '127.0.0.1' })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error()
  teardown.push(async () => {
    if (!server.listening) return
    const closed = once(server, 'close')
    if ('shutdown' in server && typeof server.shutdown === 'function') server.shutdown()
    else { server.close(); server.closeAllConnections() }
    await closed
  })
  return `http://127.0.0.1:${address.port}`
}
const mock = (mockStepMs = 10) => listen(createBridge({ upstreamBaseUrl: '', mockStepMs }))
const post = (url: string, data: unknown) => fetch(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
})
async function enqueue(base: string, data: unknown): Promise<BridgeJob> {
  const response = await post(base + '/api/jobs', data)
  expect(response.status).toBe(202)
  return response.json()
}
async function stream(base: string, id: string, last = 0) {
  const res = await fetch(`${base}/api/jobs/${id}/events`, { headers: { 'Last-Event-ID': String(last) }, signal: AbortSignal.timeout(4000) })
  expect(res.headers.get('content-type')).toContain('text/event-stream')
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  const frames: { id: number; event: string; data: BridgeJob }[] = []
  let rest = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    const blocks = (rest + value).split('\n\n')
    rest = blocks.pop()!
    for (const block of blocks) {
      const [id, event, data] = block.split('\n')
      frames.push({ id: +id.slice(4), event: event.slice(7), data: JSON.parse(data.slice(6)) })
    }
  }
  return frames
}

describe('SonicBox HTTP bridge', () => {
  it('reports health and applies loopback CORS and input validation', async () => {
    const base = await mock()
    const res = await fetch(base + '/api/health', { headers: { origin: 'http://localhost:5173' } })
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    expect(await res.json()).toEqual({ status: 'ok', upstream: 'mock', queue: { queued: 0, running: 0, total: 0 } })
    expect((await fetch(base + '/api/health', { headers: { origin: 'https://example.org' } })).status).toBe(403)
    expect((await post(base + '/api/jobs', { prompt: 'test', batch_size: 9 })).status).toBe(400)
    expect((await post(base + '/api/jobs', {})).status).toBe(400)
    expect((await fetch(base + '/api/jobs/unknown/events')).status).toBe(404)
  })
  it('persists presets across restarts, strips unrelated fields and deletes by ID', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'preset-test-'))
    teardown.push(() => rmSync(dir, { force: true, recursive: true }))
    const server = createBridge({ dataDir: dir, upstreamBaseUrl: '' })
    const url = await listen(server) + '/api/presets'
    expect((await post(url, { name: '  ' })).status).toBe(400)
    const response = await post(url, { name: 'Study', params: { prompt: 'calm', bpm: 80, ignored: 'not retained' } })
    expect(response.status).toBe(201)
    const preset = await response.json()
    expect(preset.params).toMatchObject({ prompt: 'calm', bpm: 80 })
    expect(preset.params.ignored).toBeUndefined()
    const closed = once(server, 'close')
    server.shutdown()
    await closed
    const next = await listen(createBridge({ dataDir: dir, upstreamBaseUrl: '' })) + '/api/presets'
    expect(await (await fetch(next)).json()).toEqual([preset])
    expect((await fetch(next + '/' + preset.id, { method: 'DELETE' })).status).toBe(204)
    expect(await (await fetch(next)).json()).toEqual([])
    expect((await fetch(next + '/' + preset.id, { method: 'DELETE' })).status).toBe(404)
  })
  it('rejects empty or missing batch items without changing queue metrics', async () => {
    const base = await mock()
    const url = base + '/api/batch'
    expect((await fetch(url, { method: 'POST' })).status).toBe(400)
    for (const body of ['', '{"items":[', new Uint8Array([0xff])]) {
      const res = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/json' } })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'Invalid JSON' })
    }
    for (const body of [{ items: [] }, {}, [], { items: [{ prompt: '   ' }] },
      { items: [{ prompt: 'valid' }], extra: true }, { items: 'invalid' }]) {
      const res = await post(url, body)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: expect.any(String) })
    }
    expect((await (await fetch(base + '/api/health')).json()).queue).toEqual({ queued: 0, running: 0, total: 0 })
  })
  it('validates the entire JSON batch before admitting independent FIFO jobs', async () => {
    const base = await mock()
    const url = base + '/api/batch'
    const first = { type: 'generate', params: { prompt: 'first', seed: 24, batch_size: 2 } }
    for (const items of [null, [], Array(9).fill(first), [first, { prompt: ' ' }],
      [first, null], [first, 2], [first, { prompt: 'typo', bpmm: 90 }],
      [first, { ...first, prompt: 'conflict' }], [first, { params: { prompt: 'bad', extra: true } }],
      [first, { type: 'separate', params: {} }], [first, { prompt: 'bad', bpm: 1 }]]) {
      expect((await post(url, { items })).status).toBe(400)
    }
    expect((await fetch(url, { method: 'POST', body: new FormData() })).status).toBe(415)
    expect(await (await fetch(base + '/api/jobs')).json()).toEqual([])
    const res = await post(url, { items: [first, { source_audio_id_or_path: 'input.wav' }] })
    expect(res.status).toBe(201)
    const { jobIds, jobs }: BatchCreated = await res.json()
    expect(jobIds).toEqual(jobs.map(job => job.id))
    for (const id of jobIds) {
      const lookup = await fetch(`${base}/api/jobs/${id}`)
      expect(lookup.status).toBe(200)
      expect((await lookup.json()).id).toBe(id)
    }
    expect(jobs).toMatchObject([{ type: 'generate', status: 'queued' }, { type: 'separate', status: 'queued' }])
    expect(jobs[0].id).not.toBe(jobs[1].id)
    const last = (await stream(base, jobs[1].id)).at(-1)!.data
    expect(last.status).toBe('completed')
    const earlier = (await stream(base, jobs[0].id)).at(-1)!.data
    expect(earlier.result).toMatchObject({ takes: [{ seed_value: '24' }, { seed_value: '25' }] })
    expect(earlier.updatedAt <= last.updatedAt).toBe(true)
  })
  it('rejects a bad eighth item atomically and accepts the corrected batch exactly once', async () => {
    const base = await mock()
    const url = base + '/api/batch'
    const items = Array.from({ length: 8 }, (_, i) => ({ prompt: `take ${i}`, batch_size: 1 }))
    items[7].batch_size = 9
    expect((await post(url, { items })).status).toBe(400)
    expect(await (await fetch(base + '/api/jobs')).json()).toEqual([])
    items[7].batch_size = 1
    const response = await post(url, { items })
    expect(response.status).toBe(201)
    const { jobIds }: BatchCreated = await response.json()
    expect(new Set(jobIds).size).toBe(8)
    const stored: BridgeJob[] = await (await fetch(base + '/api/jobs')).json()
    expect(stored.map(job => job.id).reverse()).toEqual(jobIds)
  })
  it('rejects an over-capacity batch without admitting a prefix', async () => {
    const base = await mock(1000)
    const url = base + '/api/batch'
    const items = Array(8).fill({ prompt: 'capacity' })
    for (let i = 0; i < 4; i++) expect((await post(url, { items })).status).toBe(201)
    expect((await post(url, { items: items.slice(0, 2) })).status).toBe(429)
    expect(await (await fetch(base + '/api/jobs')).json()).toHaveLength(32)
  })
  it('cancels queued and running jobs without later completion, then advances the FIFO', async () => {
    const base = await mock(60)
    const a = await enqueue(base, { prompt: 'first' })
    const b = await enqueue(base, { prompt: 'second' })
    const c = await enqueue(base, { type: 'separate', params: { source_audio_id_or_path: 'input.wav', two_stems: 'vocals' } })
    expect((await (await fetch(base + '/api/health')).json()).queue).toEqual({ running: 1, queued: 2, total: 3 })
    const events = stream(base, a.id)
    for (const job of [b, a]) {
      const response = await fetch(`${base}/api/jobs/${job.id}/cancel`, { method: 'POST' })
      expect((await response.json()).status).toBe('cancelled')
    }
    expect((await events).at(-1)?.event).toBe('cancelled')
    const end = (await stream(base, c.id)).at(-1)!.data
    expect(end.result).toMatchObject({ stems: [{ name: 'vocals' }, { name: 'no_vocals' }] })
    expect((await (await fetch(base + '/api/jobs')).json()).map((j: BridgeJob) => j.status)).toEqual(['completed','cancelled','cancelled'])
  })
  it('streams a batch with replayable logs and progress, then serves playable byte ranges', async () => {
    const base = await mock(25)
    const job = await enqueue(base, { type: 'generate', params: { prompt: 'test', seed: 42, batch_size: 2 } })
    expect(job.status).toBe('queued')
    const frames = await stream(base, job.id)
    expect(frames.map(f => f.event)).toEqual(expect.arrayContaining(['queued','running','log','progress','completed']))
    expect(frames.map(f => f.data.progress)).toEqual(frames.map(f => f.data.progress).sort((a,b) => a-b))
    const end = frames.at(-1)!.data
    expect(end).toMatchObject({ status: 'completed', progress: 100, result: { takes: [{ seed_value: '42' }, { seed_value: '43' }] } })
    expect(await (await fetch(`${base}/api/jobs/${job.id}`)).json()).toEqual(end)
    expect(await stream(base, job.id, frames[2].id)).toEqual(frames.slice(3))
    if (!end.result || !('takes' in end.result)) throw Error()
    const url = base + end.result.takes[0].file
    const part = await fetch(url, { headers: { Range: 'bytes=0-3' } })
    expect(part.status).toBe(206)
    expect(await part.text()).toBe('RIFF')
    expect((await fetch(url, { headers: { Range: 'bytes=999999-' } })).status).toBe(416)
  })
  it('proxies JSON and multipart to ACE, polls the task, downloads takes and sanitizes failures', async () => {
    const requests: { url: string; body: string }[] = []
    let polls = 0
    const upstream = await listen(createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      requests.push({ url: req.url!, body })
      const ok = (data: unknown) => res.end(JSON.stringify({ code: 200, data, error: null }))
      if (req.url === '/release_task') ok({ task_id: 'abc' })
      else if (req.url === '/query_result') {
        const status = [0, 1, 2][polls++]
        ok([{ task_id: 'abc', status, result: status === 2 ? 'internal details' : JSON.stringify([{ file: '/v1/audio?path=test.wav', seed_value: '9', metas: { bpm: 128 } }]) }])
      } else if (req.url === '/v1/audio?path=test.wav') res.end('audio bytes')
      else res.writeHead(404).end()
    }))
    const base = await listen(createBridge({ upstreamBaseUrl: upstream, pollMs: 5 }))
    const job = await enqueue(base, { prompt: 'fixture', thinking: true, extra: 'discard' })
    const done = (await stream(base, job.id)).at(-1)!.data
    expect(done).toMatchObject({ upstream: 'proxy', status: 'completed' })
    expect(JSON.parse(requests[0].body)).toEqual({ prompt: 'fixture', thinking: true, batch_size: 1, task_type: 'text2music' })
    expect(JSON.parse(requests[1].body)).toEqual({ task_id_list: ['abc'] })
    expect(requests[3].url).toBe('/v1/audio?path=test.wav')
    if (!done.result || !('takes' in done.result)) throw Error()
    expect(await (await fetch(base + done.result.takes[0].file)).text()).toBe('audio bytes')
    const form = new FormData()
    form.set('params', JSON.stringify({ prompt: 'fixture', task_type: 'cover' }))
    form.set('src_audio', new Blob(['fixture audio']), 'test.wav')
    const second = await (await fetch(base + '/api/jobs', { method: 'POST', body: form })).json()
    const failure = (await stream(base, second.id)).at(-1)!
    expect(requests[4].body).toContain('name="src_audio"')
    expect(requests[4].body).toContain('fixture audio')
    expect(failure.event).toBe('failed')
    expect(JSON.stringify(failure)).not.toContain('internal details')
  })
})

describe('Bridge boundary cases', () => {
  it('rejects malformed JSON and invalid UTF-8 without echoing or storing the body', async () => {
    const base = await mock()
    const invalidUtf8 = Buffer.concat([Buffer.from('{"prompt":"'), Buffer.from([0xff]), Buffer.from('"}')])
    for (const path of ['/api/presets', '/api/jobs']) {
      for (const body of ['', '{"prompt":"incomplete', invalidUtf8]) {
        const res = await fetch(base + path, { method: 'POST', body, headers: { 'Content-Type': 'application/json' } })
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ error: 'Invalid JSON' })
      }
      expect(await (await fetch(base + path)).json()).toEqual([])
    }
  })

  it('rejects invalid job and preset shapes before enqueue or persistence', async () => {
    const base = await mock()
    for (const body of [null, [], { prompt: '  ' }, { type: 'unknown', prompt: 'test' },
      { type: 'separate', params: { source_audio_id_or_path: '  ' } },
      { task_type: 'cover', prompt: 'test' }, { prompt: 'test', batch_size: 1.5 },
      { prompt: 'test', repainting_start: 10, repainting_end: 3 },
      { prompt: 'test', model: 'acestep-v15-turbo', inference_steps: 21 }]) {
      expect((await post(base + '/api/jobs', body)).status).toBe(400)
    }
    for (const body of [null, {}, { name: 'test' }, { name: 'test', params: {} }, { name: 'test', params: [] }, { name: 'test', bpm: 301 }]) {
      expect((await post(base + '/api/presets', body)).status).toBe(400)
    }
    expect(await (await fetch(base + '/api/jobs')).json()).toEqual([])
    expect(await (await fetch(base + '/api/presets')).json()).toEqual([])
  })

  it('returns a JSON 404 before opening unknown event streams or mutating missing IDs', async () => {
    const base = await mock()
    for (const [method, path] of [['GET','jobs/missing'], ['POST','jobs/missing/cancel'],
      ['GET','jobs/missing/events'], ['DELETE','presets/missing'], ['GET','bridge/audio/missing']]) {
      const res = await fetch(`${base}/api/${path}`, { method })
      expect(res.status).toBe(404)
      expect(res.headers.get('content-type')).toContain('application/json')
      expect(await res.json()).toEqual({ error: expect.any(String) })
    }
  })

  it('permits localhost preflight and error responses, but denies lookalike and opaque origins', async () => {
    const base = await mock()
    const origin = 'http://localhost:5173'
    const res = await fetch(base + '/api/jobs', { method: 'OPTIONS', headers: {
      origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type',
    } })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe(origin)
    expect(res.headers.get('vary')).toContain('Origin')
    expect(res.headers.get('access-control-allow-methods')).toContain('POST')
    expect(res.headers.get('access-control-allow-headers')).toContain('Last-Event-ID')
    const missing = await fetch(base + '/api/jobs/missing', { headers: { origin } })
    expect(missing.headers.get('access-control-allow-origin')).toBe(origin)
    for (const origin of ['null', 'http://localhost.example.org', 'https://127.0.0.1.example.org']) {
      const denied = await fetch(base + '/api/jobs', { method: 'OPTIONS', headers: { origin } })
      expect(denied.status).toBe(403)
      expect(denied.headers.has('access-control-allow-origin')).toBe(false)
    }
  })

  it('releases the SSE subscriber and heartbeat on client disconnect without cancelling work', async () => {
    const base = await mock(1000)
    const job = await enqueue(base, { prompt: 'disconnect test' })
    const url = `${base}/api/jobs/${job.id}`
    const subscription = vi.spyOn(Queue.prototype, 'subscribe')
    const intervals = vi.spyOn(globalThis, 'setInterval')
    const cleared = vi.spyOn(globalThis, 'clearInterval')
    const client = new AbortController()
    try {
      const res = await fetch(url + '/events', { signal: client.signal, headers: { origin: 'http://localhost:5173' } })
      expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
      const reader = res.body!.getReader()
      expect((await reader.read()).done).toBe(false)
      const entry = subscription.mock.contexts[0].find(job.id)
      expect(entry.subscribers.size).toBe(1)
      const heartbeat = intervals.mock.results[intervals.mock.calls.findIndex(args => args[1] === 15000)].value
      const closed = once([...entry.subscribers][0], 'close', { signal: AbortSignal.timeout(2000) })
      client.abort()
      await closed
      expect(entry.subscribers.size).toBe(0)
      expect(cleared).toHaveBeenCalledWith(heartbeat)
      expect((await (await fetch(url)).json()).status).toBe('running')
    } finally {
      client.abort()
      vi.restoreAllMocks()
    }
    await fetch(url + '/cancel', { method: 'POST' })
    const resumed = await stream(base, job.id, 1)
    expect(resumed[0].id).toBe(2)
    expect(resumed.at(-1)?.event).toBe('cancelled')
  })

  it('rejects malformed cancellation, makes retries idempotent and preserves completed results', async () => {
    const base = await mock(40)
    const job = await enqueue(base, { prompt: 'cancel test' })
    const url = `${base}/api/jobs/${job.id}/cancel`
    const invalid = await fetch(url, { method: 'POST', body: '{', headers: { 'Content-Type': 'application/json' } })
    expect(invalid.status).toBe(400)
    expect((await (await fetch(`${base}/api/jobs/${job.id}`)).json()).status).toBe('running')
    const cancelled = await (await fetch(url, { method: 'POST' })).json()
    expect(cancelled.status).toBe('cancelled')
    expect(await (await post(url, {})).json()).toEqual(cancelled)
    expect((await stream(base, job.id)).filter(frame => frame.event === 'cancelled')).toHaveLength(1)
    const next = await enqueue(base, { prompt: 'complete test' })
    const final = (await stream(base, next.id)).at(-1)!.data
    expect(final.status).toBe('completed')
    expect(await (await fetch(`${base}/api/jobs/${next.id}/cancel`, { method: 'POST' })).json()).toEqual(final)
  })
})
