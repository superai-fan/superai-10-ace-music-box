import type { BatchCreated, BridgeJob, Health, Result } from '../../bridge/src/contract'
import type { JobInput, Track } from '../domain'
import { readSaved, songwriter, type Preset } from '../presets'

export const defaultBridge = 'http://127.0.0.1:8787'
export class BridgeUnavailable extends Error {}

function endpoint(base: string) {
  const url = new URL(base.trim() || defaultBridge)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error()
  return url.href.replace(/\/+$/, '')
}
async function request<T>(base: string, path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(endpoint(base) + '/api/' + path, {
    redirect: 'error', signal: AbortSignal.timeout(10000), ...options,
  })
  if (!res.ok) throw Error('Bridge request rejected')
  return res.status === 204 ? undefined as T : res.json()
}
export async function health(base: string) {
  try {
    const data = await request<Health>(base, 'health', { signal: AbortSignal.timeout(3000) })
    if (data.status !== 'ok' || !['mock','proxy'].includes(data.upstream)) throw Error()
    return data
  } catch { throw new BridgeUnavailable() }
}
export const jobs = (base: string) => request<BridgeJob[]>(base, 'jobs')
export const cancel = (base: string, id: string) =>
  request<BridgeJob>(base, `jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' })

const post = (body: unknown): RequestInit => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
export const getPresets = (base: string) => request<unknown[]>(base, 'presets')
export const createPreset = async (base: string, preset: Preset) =>
  readSaved(await request(base, 'presets', post(preset)))
export const deletePreset = (base: string, id: string) =>
  request<void>(base, `presets/${encodeURIComponent(id)}`, { method: 'DELETE' })

function payloadFor({ config, p, mode, count, region, track, t }: JobInput) {
  const base = config.bridgeBaseUrl
  const source = mode !== 'text2music'
  const asset = source && track.asset?.bridge === endpoint(base) ? track.asset.id : undefined
  const payload = mode === 'demucs' ? {
    type: 'separate',
    params: {
      source_audio_id_or_path: asset,
      model: count === 6 ? 'htdemucs_6s' : config.demucsDefaultModel || 'htdemucs',
      device: config.demucsDevice || 'auto', two_stems: count === 2 ? 'vocals' : null,
      output_format: 'wav', shifts: p.shifts, overlap: p.overlap,
    },
  } : {
    type: 'generate',
    params: {
      ...songwriter(p, t), task_type: mode,
      ...(mode === 'complete' && { audio_duration: Math.min(600, track.duration + p.duration) }),
      ...(mode === 'cover' && { audio_cover_strength: p.strength }),
      ...((mode === 'repaint' || mode === 'lego') && { repainting_start: region[0], repainting_end: region[1] }),
      source_asset_id: asset,
    },
  }
  return { base, payload, upload: source && !asset }
}
export async function submitBatch(items: JobInput[]) {
  const payloads = items.map(item => {
    const { payload, upload } = payloadFor(item)
    if (upload) throw Error('Batch requires bridge assets')
    return payload
  })
  const { jobs } = await request<BatchCreated>(items[0].config.bridgeBaseUrl, 'batch', post({ items: payloads }))
  if (!Array.isArray(jobs) || jobs.length !== items.length ||
      jobs.some(job => typeof job?.id !== 'string' || !job.id.trim()) ||
      new Set(jobs.map(job => job.id)).size !== items.length) throw Error('Invalid batch response')
  return jobs
}
export async function submit(input: JobInput) {
  const { base, payload, upload } = payloadFor(input)
  const { track } = input
  const init: RequestInit = { method: 'POST', signal: AbortSignal.timeout(120000) }
  if (upload) {
    if (!track.file) throw new Error('Missing input audio')
    const body = new FormData()
    body.set('type', payload.type)
    body.set('params', JSON.stringify(payload.params))
    body.set('src_audio', track.file)
    init.body = body
  } else {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = JSON.stringify(payload)
  }
  return request<BridgeJob>(base, 'jobs', init)
}

/** EventSource retries with Last-Event-ID. Only resolve once and never resubmit a disconnected job. */
export function observe(base: string, id: string, signal: AbortSignal, update: (job: BridgeJob) => void) {
  return new Promise<Result>((resolve, reject) => {
    signal.throwIfAborted()
    const url = `${endpoint(base)}/api/jobs/${encodeURIComponent(id)}/events`
    const source = new EventSource(url)
    let timeout: ReturnType<typeof setTimeout> | undefined
    let last = 0
    function close() {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      source.close()
    }
    function abort() { close(); reject(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
    source.onopen = () => { clearTimeout(timeout); timeout = undefined }
    source.onerror = () => {
      timeout ??= setTimeout(() => { close(); reject(new BridgeUnavailable()) }, 12000)
    }
    for (const event of ['queued','running','log','progress','completed','failed','cancelled']) {
      source.addEventListener(event, (message) => {
        try {
          const frame = message as MessageEvent<string>
          if (frame.lastEventId && +frame.lastEventId <= last) return
          last = +frame.lastEventId
          const job: BridgeJob = JSON.parse(frame.data)
          if (job.id !== id) throw Error()
          update(job)
          if (job.status === 'completed' && job.result) { close(); resolve(job.result) }
          else if (job.status === 'failed' || job.status === 'cancelled') throw Error(job.error)
        } catch (error) { close(); reject(error) }
      })
    }
  })
}

export async function decodeResults(base: string, result: Result, templates: Track[], signal: AbortSignal) {
  const bridge = endpoint(base)
  const context = new AudioContext({ sampleRate: 44100 })
  async function decode(path: string) {
    if (!/^\/api\/bridge\/audio\/[\w-]+$/.test(path)) throw Error()
    const res = await fetch(bridge + path, { signal, redirect: 'error' })
    if (!res.ok) throw Error()
    const buffer = await context.decodeAudioData(await res.arrayBuffer())
    signal.throwIfAborted()
    const mono = buffer.getChannelData(0).slice()
    if (buffer.numberOfChannels > 1) {
      const right = buffer.getChannelData(1)
      for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] + right[i]) / 2
    }
    return mono
  }
  try {
    if ('takes' in result) {
      const tracks: Track[] = []
      for (const [i, take] of result.takes.entries()) {
        const template = templates[i]
        if (!template) throw Error()
        const audio = await decode(take.file)
        tracks.push({ ...template, audio, duration: audio.length / 44100, source: undefined,
          asset: { bridge, id: take.file.split('/').pop()! }, bpm: take.metas.bpm || template.bpm,
          seed: Number(take.seed_value) || template.seed })
      }
      if (!tracks.length) throw Error()
      return tracks
    }
    const names = ['vocals','drums','bass','other','guitar','piano','no_vocals']
    const stemAudio: Float32Array[] = []
    let audio: Float32Array | undefined
    for (const stem of result.stems) {
      const samples = await decode(stem.audio_url)
      audio ??= new Float32Array(samples.length)
      if (samples.length !== audio.length) throw Error()
      stemAudio[names.indexOf(stem.name)] = samples
      for (let i = 0; i < samples.length; i++) audio[i] += samples[i]
    }
    if (!audio) throw Error()
    return [{ ...templates[0], count: result.stems.length, stemAudio, audio, duration: audio.length / 44100 }]
  } finally { void context.close() }
}
