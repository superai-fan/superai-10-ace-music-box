import { spawn } from 'node:child_process'
import { openAsBlob } from 'node:fs'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { Assets, extension } from './assets.js'
import type { Result, Stem, Take, Upstream } from './contract.js'
import type { AceReleaseTaskRequest, DemucsSeparateRequest, Task, Uploads } from './schema.js'

export interface AdapterOptions {
  upstreamBaseUrl?: string
  pollMs?: number
  mockStepMs?: number
}
type Progress = (value: number, log?: string) => void
const takeSchema = z.object({
  file: z.string().min(1), seed_value: z.coerce.string().default(''),
  metas: z.object({ bpm: z.coerce.number().optional(), duration: z.coerce.number().optional(),
    keyscale: z.string().optional(), timesignature: z.coerce.string().optional(), genres: z.string().optional(),
  }).catch({}), dit_model: z.string().optional(), lm_model: z.string().optional(),
})
function channels(p: DemucsSeparateRequest): Stem['name'][] {
  if (p.two_stems) return [p.two_stems, `no_${p.two_stems}`]
  return p.model === 'htdemucs_6s' ? ['vocals','drums','bass','other','guitar','piano'] : ['vocals','drums','bass','other']
}

// Fixed two-second PCM test signal. Mock jobs never invoke a model or contact a network.
function preview(seed: number) {
  const rate = 16000, bytes = rate * 4
  const wav = Buffer.alloc(44 + bytes)
  wav.write('RIFF'); wav.writeUInt32LE(bytes + 36, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(bytes, 40)
  for (let i = 0; i < bytes / 2; i++) {
    const t = i / rate
    wav.writeInt16LE(2048 * Math.sin(2 * Math.PI * (180 + (seed % 24) * 16) * t) * Math.sin(Math.PI * t / 2), 44 + 2*i)
  }
  return wav
}

// No shell, no untrusted command names, no inherited upstream credentials.
function run(command: 'demucs' | 'ffmpeg', args: string[], signal: AbortSignal, onLine?: (line: string) => void) {
  signal.throwIfAborted()
  return new Promise<string>((resolve, reject) => {
    const { PATH, HOME, USERPROFILE, SystemRoot, TEMP, TMP, TORCH_HOME, CUDA_VISIBLE_DEVICES } = process.env
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true,
      env: { PATH, HOME, USERPROFILE, SystemRoot, TEMP, TMP, TORCH_HOME, CUDA_VISIBLE_DEVICES } })
    let output = ''
    let killer: NodeJS.Timeout | undefined
    const abort = () => {
      child.kill('SIGTERM')
      killer = setTimeout(() => child.kill('SIGKILL'), 2000)
    }
    signal.addEventListener('abort', abort, { once: true })
    child.stderr.setEncoding('utf8').on('data', (line: string) => {
      output = (output + line).slice(-8192)
      if (!signal.aborted) onLine?.(line)
    })
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(killer)
      signal.removeEventListener('abort', abort)
      if (code === 0 && !signal.aborted) resolve(output)
      else reject(new Error('Audio process failed'))
    })
  })
}

export class UpstreamAdapter {
  readonly mode: Upstream
  private readonly base: string
  constructor(private assets: Assets, private options: AdapterOptions) {
    this.base = (options.upstreamBaseUrl ?? process.env.UPSTREAM_BASE_URL ?? '').trim().replace(/\/+$/, '')
    if (this.base) {
      const url = new URL(this.base)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
        throw new Error('Invalid upstream URL')
    }
    this.mode = this.base ? 'proxy' : 'mock'
  }
  async execute(id: string, task: Task, progress: Progress, signal: AbortSignal): Promise<Result> {
    if (this.mode === 'mock') {
      for (const value of [10, 30, 55, 80, 95]) {
        await sleep(this.options.mockStepMs ?? 200, undefined, { signal })
        progress(value, value === 10 ? 'Simulating locally' : undefined)
      }
      if (task.type === 'generate') {
        const takes: Take[] = []
        for (let i = 0; i < task.params.batch_size; i++) {
          const seed = Math.max(0, task.params.seed ?? 0) + i
          takes.push({ file: await this.assets.save('wav', preview(seed), signal), seed_value: String(seed),
            metas: { bpm: task.params.bpm ?? 120, duration: 2 } })
        }
        return { takes }
      }
      const stems: Stem[] = []
      for (const name of channels(task.params)) stems.push({ name, peak_db: -24.1, duration_sec: 2,
        audio_url: await this.assets.save('wav', preview(stems.length), signal) })
      return { job_id: id, model: task.params.model, progress: 100, status: 'completed', stems }
    }
    return task.type === 'generate' ? this.generate(task.params, task.uploads, progress, signal)
      : this.separate(id, task.params, task.uploads.src_audio, progress, signal)
  }
  private async request(path: string, signal: AbortSignal, body?: FormData | object) {
    const headers = new Headers()
    if (process.env.ACESTEP_API_KEY) headers.set('Authorization', `Bearer ${process.env.ACESTEP_API_KEY}`)
    if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json')
    const response = await fetch(this.base + path, { headers, method: body ? 'POST' : 'GET',
      body: body instanceof FormData ? body : JSON.stringify(body), redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]) })
    if (!response.ok) throw new Error('Upstream HTTP failure')
    return response
  }
  private async post(path: string, body: object, signal: AbortSignal) {
    const response = await this.request(path, signal, body)
    const envelope = z.object({ code: z.literal(200), error: z.null().optional(), data: z.unknown() })
    return envelope.parse(await response.json()).data
  }
  private async generate(input: AceReleaseTaskRequest, files: Uploads, progress: Progress, signal: AbortSignal) {
    const { source_asset_id, ...params } = input
    let payload: object = params
    if (source_asset_id || files.src_audio || files.reference_audio) {
      const form = new FormData()
      for (const [key, value] of Object.entries(params)) if (value != null) form.set(key, String(value))
      for (const [key, file] of Object.entries(files)) if (file) form.set(key, file, `input.${extension(file.name)}`)
      if (source_asset_id) {
        const path = await this.assets.source(source_asset_id)
        form.set('src_audio', await openAsBlob(path), `input.${extension(path)}`)
      }
      payload = form
    }
    progress(5, 'Submitting to ACE-Step')
    const { task_id } = z.object({ task_id: z.string().min(1) }).parse(await this.post('/release_task', payload, signal))
    progress(10, 'Waiting for ACE-Step')
    for (;;) {
      const data = await this.post('/query_result', { task_id_list: [task_id] }, signal)
      const row = z.array(z.object({ task_id: z.string(), status: z.union([z.literal(0),z.literal(1),z.literal(2)]),
        result: z.unknown(), progress: z.number().optional() })).parse(data).find(r => r.task_id === task_id)
      if (!row || row.status === 2) throw new Error('Generation failed')
      if (row.status === 1) {
        const result = typeof row.result === 'string' ? JSON.parse(row.result) : row.result
        const takes = z.array(takeSchema).min(1).max(8).parse(result)
        for (const [i, take] of takes.entries()) {
          progress(90 + Math.floor(i * 9 / takes.length), `Downloading take ${i+1}`)
          // Reconstruct only the documented path parameter; never forward an arbitrary URL or query.
          const path = take.file.startsWith('/v1/audio?') ? new URLSearchParams(take.file.split('?')[1]).get('path') : take.file
          if (!path) throw new Error('Missing audio path')
          const response = await this.request(`/v1/audio?path=${encodeURIComponent(path)}`, signal)
          const ext = extension(path, params.audio_format === 'wav32' ? 'wav' : params.audio_format)
          take.file = await this.assets.save(ext, response, signal)
        }
        return { takes }
      }
      if (row.progress != null) progress(Math.min(89, Math.round(row.progress <= 1 ? row.progress * 100 : row.progress)))
      await sleep(this.options.pollMs ?? 1000, undefined, { signal })
    }
  }
  private async separate(id: string, p: DemucsSeparateRequest, upload: File | undefined, progress: Progress, signal: AbortSignal): Promise<Result> {
    const dir = await mkdtemp(join(this.assets.directory, 'separate-'))
    try {
      const file = upload?.name ?? await this.assets.source(p.source_audio_id_or_path!)
      const input = join(dir, `input.${extension(file)}`)
      if (upload) await writeFile(input, new Uint8Array(await upload.arrayBuffer()), { signal })
      else await copyFile(file, input)
      const args = ['-n', p.model, '-o', dir, '--shifts', String(p.shifts ?? 1), '--overlap', String(p.overlap ?? 0.25), '--clip-mode', p.clip_mode ?? 'rescale']
      if (p.device && p.device !== 'auto') args.push('-d', p.device)
      if (p.two_stems) args.push('--two-stems', p.two_stems)
      if (p.output_format === 'flac') args.push('--flac')
      if (p.output_format === 'mp3') args.push('--mp3', '--mp3-bitrate', String(p.mp3_bitrate ?? 320))
      progress(5, 'Separating with Demucs')
      await run('demucs', [...args, input], signal, line => {
        for (const match of line.matchAll(/(\d{1,3})%/g)) progress(Math.min(90, Math.round(+match[1] * 0.9)))
      })
      const stems: Stem[] = []
      for (const name of channels(p)) {
        progress(91 + stems.length, `Reading ${name}`)
        const path = join(dir, p.model, 'input', `${name}.${p.output_format}`)
        const stats = await run('ffmpeg', ['-nostdin','-hide_banner','-i',path,'-af','volumedetect','-f','null','-'], signal)
        const time = /Duration: (\d+):(\d+):([\d.]+)/.exec(stats)
        const peak = /max_volume:\s*(-?[\d.]+)/.exec(stats)
        if (!time || !peak) throw new Error('Invalid stem')
        stems.push({ name, peak_db: +peak[1], duration_sec: +time[1]*3600 + +time[2]*60 + +time[3],
          audio_url: await this.assets.save(p.output_format, path, signal) })
      }
      return { job_id: id, model: p.model, status: 'completed', progress: 100, stems }
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
}
