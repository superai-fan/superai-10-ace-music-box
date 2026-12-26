export type Upstream = 'mock' | 'proxy'
export type Status = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
export interface Health {
  status: 'ok'
  upstream: Upstream
  queue: { queued: number; running: number; total: number }
}
export interface Take {
  file: string
  seed_value: string
  metas: { bpm?: number; duration?: number; keyscale?: string; timesignature?: string; genres?: string }
  dit_model?: string
  lm_model?: string
}
export interface Stem {
  name: 'vocals' | 'drums' | 'bass' | 'other' | 'guitar' | 'piano' | `no_${'vocals'|'drums'|'bass'|'other'}`
  audio_url: string
  peak_db: number
  duration_sec: number
}
export type Result = { takes: Take[] } | {
  job_id: string; model: string; status: 'completed'; progress: 100; stems: Stem[]
}
export interface BatchCreated {
  jobIds: string[]
  jobs: BridgeJob[]
}
export interface BridgeJob {
  id: string
  type: 'generate' | 'separate'
  upstream: Upstream
  status: Status
  progress: number
  createdAt: string
  updatedAt: string
  logs: string[]
  result?: Result
  error?: string
}
