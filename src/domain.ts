export type T = (...pair: string[]) => string
export const tabs = [
  ['音乐生成', 'Generate'],
  ['重绘与翻唱', 'Repaint & Cover'],
  ['分轨混音', 'Stem Mixer'],
  ['LoRA 与模型', 'LoRA & Models'],
] as const
export const modes = {
  text2music: ['文生音乐', 'Text to music'],
  cover: ['风格翻唱', 'Style cover'],
  repaint: ['局部重绘', 'Repaint'],
  lego: ['增添音轨', 'Add layer'],
  complete: ['续写', 'Extend'],
  demucs: ['分离音轨', 'Separate stems'],
} as const
export type Mode = keyof typeof modes
export const presets = [
  [
    '未来感的合成器流行，温暖的模拟音色，律动感贝斯，空灵女声，夜晚公路的自由氛围。',
    'Futuristic synth pop, warm analog textures, pulsing bass and airy vocals on a midnight drive.',
  ],
  [
    '轻柔电钢琴，雨滴声与低保真鼓组，慵懒的午后。',
    'Soft electric piano, raindrops and lo-fi drums for a lazy afternoon.',
  ],
  [
    '宏大的弦乐与电子节拍交织，充满希望的日出。',
    'Sweeping strings and electronic beats at a hopeful sunrise.',
  ],
] as const
export const lines = [
  '[Verse]\n风穿过沉睡的街道\n霓虹在眼底燃烧\n\n[Chorus]\n追着光，越过地平线',
  '[Verse]\nWind through the sleeping streets\nNeon sparks beneath our feet\n\n[Chorus]\nChase the light beyond the skyline',
] as const
export const defaults = {
  prompt: undefined as string | undefined,
  lyrics: undefined as string | undefined,
  instrumental: false,
  thinking: true,
  bpm: 120,
  key: 'Am',
  time: '4/4',
  duration: 180,
  steps: 8,
  batch: 1,
  language: 'zh',
  format: 'wav',
  seed: -1,
  strength: 0.65,
  model: 'acestep-v15-turbo',
  slot: 1,
  adapter: '',
  enabled: false,
  scale: 0.8,
  shifts: 1,
  overlap: 0.25,
}
export type Params = typeof defaults
export const keys = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const keyName = (key: string, t: T) =>
  key.replace(/m$/, t(' 小调', ' minor')) + (key.endsWith('m') ? '' : t(' 大调', ' major'))
export const pad = (n: number) => Math.floor(n).toString().padStart(2, '0')
export const clock = (s: number) => `${pad(s / 60)}:${pad(s % 60)}`
export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(x, b))
export type Region = [number, number]
export interface Track {
  id: number
  title: readonly [string, string]
  art: number
  bpm: number
  key: string
  time: string
  duration: number
  seed: number
  count: number
  audio?: Float32Array
  file?: File
  asset?: { bridge: string; id: string }
  stemAudio?: Float32Array[]
  simulated?: boolean
  instrumental?: boolean
  source?: Track
  mode?: Mode
  region?: Region
  strength?: number
  group?: number
  letter?: string
}
const names = [
  ['霓虹地平线', 'Neon Horizon'],
  ['午夜信号', 'Midnight Signal'],
  ['落日余温', 'Amber Dusk'],
  ['深海回响', 'Ocean Echo'],
  ['粉色星云', 'Pink Nebula'],
] as const
export const library: Track[] = names.map((title, id) => ({
  title,
  id,
  art: id,
  bpm: [120, 108, 96, 80, 128][id],
  key: ['Am', 'Fm', 'C', 'Dm', 'G'][id],
  time: '4/4',
  duration: [180, 204, 156, 228, 197][id],
  seed: 31 + id * 7,
  count: 4,
}))
const covers = import.meta.glob<string>('./art/scene*.png', { eager: true, import: 'default' })
export const art = (track: Track) => `url(${covers[`./art/scene${track.art}.png`]})`
export interface JobInput {
  config: { bridgeBaseUrl: string; demucsDevice: string; demucsDefaultModel: string }
  p: Params
  mode: Mode
  count: number
  region: Region
  track: Track
  t: T
}
export interface Job {
  id: number
  mode: Mode
  progress: number
  results: Track[]
  remote?: boolean
  stage?: string
  failed?: boolean
  retry?: JobInput
  description?: string
}
export const stems = [
  ['人声', 'Vocals'],
  ['鼓组', 'Drums'],
  ['贝斯', 'Bass'],
  ['其他', 'Other'],
  ['吉他', 'Guitar'],
  ['钢琴', 'Piano'],
  ['伴奏', 'Backing'],
] as const
export const colors = ['#7caf2d', '#14acc7', '#a375f2', '#e57e30', '#478bea', '#f162aa', '#14acc7']
export const indices = (count: number) =>
  count === 2 ? [0, 6] : Array.from({ length: count }, (_, i) => i)
export const freshMix = () =>
  stems.map((_, i) => ({ mute: false, solo: false, gain: [0, -2, -3, -4, -4, -4, -1][i], pan: 0 }))
export type Mix = ReturnType<typeof freshMix>
export function gain(mix: Mix, i: number, ids: number[]) {
  return mix[i].mute || (!mix[i].solo && ids.some((j) => mix[j].solo)) ? 0 : 10 ** (mix[i].gain / 20)
}
