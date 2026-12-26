import { defaults, keys, lines, presets, type Params, type T } from './domain'

// The portable format is the bridge's {name, params} envelope. Only songwriter
// controls are portable: never spread settings, file references or arbitrary JSON.
export function songwriter(p: Params, t: T) {
  return {
    prompt: p.prompt ?? t(...presets[0]),
    lyrics: p.instrumental ? '[Instrumental]' : p.lyrics ?? t(...lines),
    thinking: p.thinking, vocal_language: p.language, audio_format: p.format, model: p.model,
    bpm: p.bpm, key_scale: p.key, time_signature: p.time.split('/')[0], audio_duration: p.duration,
    inference_steps: p.steps, use_random_seed: p.seed < 0, seed: p.seed, batch_size: p.batch,
  }
}
export type Preset = { name: string; params: ReturnType<typeof songwriter> }
export type SavedPreset = Preset & { id: string }

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error()
  return value as Record<string, unknown>
}
function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length > max) throw Error()
  return value
}
function option(value: unknown, choices: string[]) {
  if (typeof value !== 'string' || !choices.includes(value)) throw Error()
  return value
}
function integer(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw Error()
  return value
}
export function readPreset(input: unknown): Preset {
  const data = object(input)
  if (Object.keys(data).some(key => key !== 'name' && key !== 'params')) throw Error()
  const name = text(data.name, 100).trim()
  const fields = object(data.params)
  const base = songwriter({ ...defaults, prompt: '', lyrics: '' }, () => '')
  const provided = Object.keys(fields)
  if (!name || !provided.length || provided.some(key => !Object.hasOwn(base, key))) throw Error()
  const p = { ...base, ...fields }
  if (typeof p.thinking !== 'boolean' || typeof p.use_random_seed !== 'boolean') throw Error()
  const model = option(p.model, ['acestep-v15-turbo', 'acestep-v15-base'])
  const seed = integer(p.seed, -1, 2147483647)
  return { name, params: {
    prompt: text(p.prompt, 500), lyrics: text(p.lyrics, 32768), thinking: p.thinking,
    vocal_language: option(p.vocal_language, ['zh', 'en', 'ja', 'ko', 'fr']),
    audio_format: option(p.audio_format, ['wav', 'mp3', 'flac', 'opus', 'aac']), model,
    bpm: integer(p.bpm, 30, 300),
    key_scale: option(p.key_scale, keys.flatMap(k => [k, k + 'm'])),
    time_signature: option(p.time_signature, ['2', '3', '4', '6']),
    audio_duration: integer(p.audio_duration, 10, 600),
    inference_steps: integer(p.inference_steps, 1, model.endsWith('turbo') ? 20 : 200),
    batch_size: integer(p.batch_size, 1, 8), seed,
    use_random_seed: fields.use_random_seed === undefined ? seed < 0 : p.use_random_seed,
  } }
}
export function readSaved(input: unknown): SavedPreset {
  // The bridge adds an ID and defaults task_type. Neither belongs in a portable file.
  const { id, params, ...data } = object(input)
  const { task_type, ...fields } = object(params)
  const savedId = text(id, 128)
  if (!savedId.trim() || (task_type !== undefined && task_type !== 'text2music')) throw Error()
  return { id: savedId, ...readPreset({ ...data, params: fields }) }
}
export function applyPreset(p: Preset['params']): Params {
  return {
    ...defaults, prompt: p.prompt, lyrics: p.lyrics === '[Instrumental]' ? '' : p.lyrics,
    instrumental: p.lyrics === '[Instrumental]', thinking: p.thinking, language: p.vocal_language,
    format: p.audio_format, model: p.model, bpm: p.bpm, key: p.key_scale,
    time: p.time_signature === '6' ? '6/8' : `${p.time_signature}/4`, duration: p.audio_duration,
    steps: p.inference_steps, seed: p.use_random_seed ? -1 : p.seed, batch: p.batch_size,
  }
}
