import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { BridgeJob, Health } from './contract.js'
import { HttpError, type Task } from './schema.js'
import type { UpstreamAdapter } from './upstreamAdapter.js'

interface Entry {
  job: BridgeJob
  events: string[]
  subscribers: Set<ServerResponse>
  task?: Task
  controller?: AbortController
}
const terminal = (job: BridgeJob) => job.status !== 'queued' && job.status !== 'running'
const now = () => new Date().toISOString()

/** One active worker. Cancellation is terminal immediately, but the slot is released only after cleanup. */
export class Queue {
  private entries = new Map<string, Entry>()
  private pending: Entry[] = []
  private busy = false
  private stopped = false
  constructor(private db: DatabaseSync, private adapter: UpstreamAdapter) {
    db.exec('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, snapshot TEXT NOT NULL)')
    for (const { snapshot } of db.prepare('SELECT snapshot FROM jobs ORDER BY rowid').all()) {
      const job: BridgeJob = JSON.parse(String(snapshot))
      const entry: Entry = { job, events: [], subscribers: new Set() }
      this.entries.set(job.id, entry)
      if (!terminal(job)) {
        job.status = 'failed'
        job.error = 'Bridge restarted before completion'
        this.emit(entry, 'failed', job.error)
      }
    }
  }
  list() { return Array.from(this.entries.values(), e => e.job).reverse() }
  metrics(): Health['queue'] {
    // Count the occupied worker until cancellation cleanup releases its slot.
    return { queued: this.pending.length, running: Number(this.busy), total: this.entries.size }
  }
  find(id: string) {
    const entry = this.entries.get(id)
    if (!entry) throw new HttpError(404, 'Job not found')
    return entry
  }
  enqueue(task: Task) {
    return this.enqueueBatch([task])[0]
  }
  enqueueBatch(tasks: Task[]) {
    if (this.pending.length + tasks.length > 32) throw new HttpError(429, 'Queue is full')
    // Publish only after every snapshot has been persisted, in request order.
    const entries: Entry[] = tasks.map(task => ({
      job: { id: randomUUID(), type: task.type, upstream: this.adapter.mode,
        status: 'queued', progress: 0, logs: [], createdAt: now(), updatedAt: now() },
      task, events: [], subscribers: new Set(),
    }))
    this.db.exec('BEGIN')
    try {
      for (const entry of entries) this.emit(entry, 'queued', 'Queued')
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    for (const entry of entries) this.entries.set(entry.job.id, entry)
    this.pending.push(...entries)
    setImmediate(() => void this.pump())
    return entries.map(entry => entry.job)
  }
  cancel(id: string) {
    const entry = this.find(id)
    if (!terminal(entry.job)) {
      entry.controller?.abort()
      this.pending = this.pending.filter(e => e !== entry)
      delete entry.task
      entry.job.status = 'cancelled'
      this.emit(entry, 'cancelled', 'Cancelled')
    }
    return entry.job
  }
  stop() {
    this.stopped = true
    for (const { job } of this.entries.values()) if (!terminal(job)) this.cancel(job.id)
  }
  private async pump() {
    if (this.stopped || this.busy) return
    const entry = this.pending.shift()
    if (!entry?.task) return
    this.busy = true
    const { job, task } = entry
    const controller = entry.controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(3600000)])
    const progress = (value: number, message?: string) => {
      if (signal.aborted || terminal(job)) return
      if (message) this.emit(entry, 'log', message)
      if (value > job.progress) {
        job.progress = value
        this.emit(entry, 'progress')
      }
    }
    try {
      job.status = 'running'
      this.emit(entry, 'running', 'Started')
      const result = await this.adapter.execute(job.id, task, progress, signal)
      signal.throwIfAborted()
      job.result = result
      job.status = 'completed'
      job.progress = 100
      this.emit(entry, 'completed', 'Completed')
    } catch {
      if (!controller.signal.aborted) {
        job.status = 'failed'
        job.error = signal.aborted ? 'Job timed out' : job.type === 'generate' ? 'ACE-Step generation failed' : 'Demucs separation failed'
        this.emit(entry, 'failed', job.error)
      }
    } finally {
      delete entry.task
      delete entry.controller
      this.busy = false
      setImmediate(() => void this.pump())
    }
  }
  private emit(entry: Entry, event: string, message?: string) {
    const { job, subscribers, events } = entry
    job.updatedAt = now()
    if (message) job.logs.push(message)
    const data = JSON.stringify(job)
    this.db.prepare('INSERT INTO jobs VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot').run(job.id, data)
    const frame = `id: ${events.length + 1}\nevent: ${event}\ndata: ${data}\n\n`
    events.push(frame)
    for (const res of subscribers) {
      res.write(frame)
      if (terminal(job)) res.end()
    }
    if (terminal(job)) subscribers.clear()
  }
  subscribe(id: string, last: number, res: ServerResponse) {
    const { job, subscribers, events } = this.find(id)
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no', Connection: 'keep-alive' })
    res.flushHeaders()
    const cursor = Number.isSafeInteger(last) && last >= 0 && last <= events.length ? last : 0
    for (const frame of events.slice(cursor)) res.write(frame)
    if (terminal(job)) {
      // After a restart only the durable final snapshot is available.
      if (!events.length) res.write(`event: ${job.status}\ndata: ${JSON.stringify(job)}\n\n`)
      res.end()
      return
    }
    subscribers.add(res)
    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 15000)
    res.once('close', () => { clearInterval(heartbeat); subscribers.delete(res) })
  }
}
