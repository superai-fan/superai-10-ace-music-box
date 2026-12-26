import { z } from 'zod'

const text = z.string().max(32768)
const number = z.number().finite()
const integer = number.int()
const asset = z.string().uuid()
const channel = z.enum(['vocals', 'drums', 'bass', 'other'])
export const ace = z.object({
  prompt: text, lyrics: text.optional(), thinking: z.boolean().optional(), vocal_language: text.optional(),
  audio_format: z.enum(['mp3','flac','wav','wav32','opus','aac']).optional(),
  sample_mode: z.boolean().optional(), sample_query: text.optional(), use_format: z.boolean().optional(),
  model: z.string().max(128).nullish(), bpm: integer.min(30).max(300).nullish(), key_scale: text.optional(),
  time_signature: z.enum(['','2','3','4','6']).optional(), audio_duration: number.min(10).max(600).nullish(),
  inference_steps: integer.min(1).max(200).optional(), guidance_scale: number.optional(),
  use_random_seed: z.boolean().optional(), seed: integer.safe().optional(), batch_size: integer.min(1).max(8).default(1),
  shift: number.min(1).max(5).optional(), infer_method: z.enum(['ode','sde']).optional(),
  task_type: z.enum(['text2music','cover','repaint','lego','extract','complete']).default('text2music'),
  repainting_start: number.nonnegative().optional(), repainting_end: number.nonnegative().nullish(),
  chunk_mask_mode: z.enum(['auto','explicit']).optional(), audio_cover_strength: number.min(0).max(1).optional(),
  reference_audio_path: text.nullish(), src_audio_path: text.nullish(), lm_temperature: number.optional(),
  lm_cfg_scale: number.optional(), use_cot_caption: z.boolean().optional(), use_cot_language: z.boolean().optional(),
  source_asset_id: asset.optional(),
}).refine(p => !p.model?.includes('turbo') || (p.inference_steps ?? 8) <= 20, 'Invalid turbo steps')
  .refine(p => p.repainting_end == null || p.repainting_end > (p.repainting_start ?? 0), 'Invalid edit region')
export const demucs = z.object({
  source_audio_id_or_path: z.string().trim().min(1).max(1024).optional(),
  model: z.enum(['htdemucs','htdemucs_ft','htdemucs_6s','hdemucs_mmi','mdx','mdx_extra','mdx_q','mdx_extra_q']).default('htdemucs'),
  device: z.enum(['auto','cpu','cuda','mps']).optional(), two_stems: channel.nullish(),
  shifts: integer.min(0).max(10).optional(), overlap: number.min(0).max(0.99).optional(),
  output_format: z.enum(['wav','flac','mp3']).default('wav'), mp3_bitrate: integer.min(32).max(320).optional(),
  clip_mode: z.enum(['rescale','clamp','none']).optional(),
})
export type AceReleaseTaskRequest = z.infer<typeof ace>
export type DemucsSeparateRequest = z.infer<typeof demucs>
export type Uploads = Partial<Record<'src_audio' | 'reference_audio', File>>
export type Task = ({ type: 'generate'; params: AceReleaseTaskRequest } |
  { type: 'separate'; params: DemucsSeparateRequest }) & { uploads: Uploads }

const wrapper = z.object({
  type: z.enum(['generate', 'separate', 'demucs']).optional(), params: z.record(z.unknown()).optional(),
}).passthrough()
export function parseTask(body: unknown, uploads: Uploads, route?: string): Task {
  return parseFields(wrapper.parse(body), uploads, route)
}
function parseFields({ type, params, ...flat }: z.infer<typeof wrapper>, uploads: Uploads, route?: string): Task {
  const input = params ?? flat
  const kind = route ?? type ?? (input.task_type === 'demucs' || 'source_audio_id_or_path' in input ? 'separate' : 'generate')
  if (kind === 'separate' || kind === 'demucs') {
    const params = demucs.parse(input)
    if (!params.source_audio_id_or_path && !uploads.src_audio) throw new HttpError(400, 'Missing source audio')
    return { type: 'separate', params, uploads }
  }
  const generation = ace.parse(input)
  const hasSource = uploads.src_audio || generation.source_asset_id || generation.src_audio_path?.trim()
  const hasReference = uploads.reference_audio || generation.reference_audio_path?.trim()
  if (generation.task_type !== 'text2music' && !hasSource && !(generation.task_type === 'cover' && hasReference)) {
    throw new HttpError(400, 'Missing source audio')
  }
  if (generation.task_type === 'text2music' && !generation.prompt.trim() && !generation.lyrics?.trim()
      && !generation.sample_mode && !generation.sample_query?.trim() && !hasReference) {
    throw new HttpError(400, 'Missing generation input')
  }
  return { type: 'generate', params: generation, uploads }
}
// A batch is a list of independent jobs, not a generation's batch_size (takes).
const batch = z.object({ items: z.array(wrapper).min(1).max(8) }).strict()
export function parseBatch(body: unknown): Task[] {
  return batch.parse(body).items.map(item => {
    const task = parseFields(item, {})
    // Single-job parsing strips unknown keys. In a batch reject typos or mixed
    // flat/nested input rather than silently running multiple unintended jobs.
    const { type, params, ...flat } = item
    if (params && Object.keys(flat).length) throw new HttpError(400, 'Mixed batch item fields')
    const fields = params ?? flat
    for (const key of Object.keys(fields)) {
      if (key === 'task_type' && task.type === 'separate' && fields[key] === 'demucs') continue
      if (!Object.hasOwn(task.params, key)) throw new HttpError(400, 'Unknown batch item field')
    }
    return task
  })
}
export function parsePreset(body: unknown) {
  const { name, params, ...fields } = z.object({
    name: z.string().trim().min(1).max(100), params: z.record(z.unknown()).optional(),
  }).passthrough().parse(body)
  const input = params ?? fields
  const { source_asset_id, src_audio_path, reference_audio_path, ...safe } = ace.parse({prompt: '', ...input})
  if (!Object.keys(input).some(key => Object.hasOwn(safe, key))) throw new HttpError(400, 'Missing preset parameters')
  return { name, params: safe }
}
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
