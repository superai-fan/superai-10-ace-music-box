import { clamp, gain, indices, keys, type Track, type Mix } from './domain'
export const rate = 44100
const tau = 2 * Math.PI
// The demo uses a repeating four-bar score, not a recording or a model response.
function synth(track: Track) {
  const beat = 60 / track.bpm,
    beats = parseInt(track.time),
    length = Math.round(rate * beat * beats * 4)
  const buffers = Array.from({ length: 6 }, () => new Float32Array(length))
  let seed = track.seed | 1
  const root = 55 * 2 ** ((keys.indexOf(track.key.replace('m', '')) - 9) / 12)
  const minor = track.key.endsWith('m')
  for (let b = 0; b < beats * 4; b++) {
    const chord = (Math.floor(b / beats) + track.seed) % 4
    const hz = root * 2 ** ((minor ? [0, 8, 3, 10] : [0, 7, 9, 5])[chord] / 12)
    const third = 2 ** ((minor ? chord === 0 : chord === 2) ? 3 / 12 : 4 / 12)
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0
    const note = hz * [4, 6, 4 * third, 8][(seed >>> 20) % 4]
    const from = Math.round(b * rate * beat),
      to = Math.min(length, Math.round((b + 1) * rate * beat))
    for (let j = from; j < to; j++) {
      const t = (j - from) / rate,
        phase = t * tau * hz,
        env = Math.min(1, t * 30, (beat - t) * 30),
        half = t % (beat / 2)
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0
      const noise = seed / 2147483648
      const vocal = note * t * tau + 0.055 * Math.sin(33 * t)
      const pad = phase + tau * hz * beat * (b % beats)
      buffers[0][j] = track.instrumental
        ? 0
        : 0.092 * env * (Math.sin(vocal) + 0.26 * Math.sin(vocal * 2)) * Math.exp(-t * 0.92)
      buffers[1][j] =
        0.32 * Math.sin(tau * (48 * t + 2.3 * (1 - Math.exp(-42 * t)))) * Math.exp(-t * 16) +
        noise * (0.058 * Math.exp(-half * 64) + (b % 2 ? 0.125 * Math.exp(-t * 21) : 0))
      buffers[2][j] = 0.17 * env * Math.sin(phase) * Math.exp(-t * 2)
      buffers[3][j] =
        0.038 *
        Math.min(1, (t + beat * (b % beats)) * 6, (beat * (beats - (b % beats)) - t) * 8) *
        (Math.sin(pad * 2) + Math.sin(pad * 2 * third) + Math.sin(pad * 3.005))
      buffers[4][j] = 0.054 * Math.sin(phase * 3) * Math.exp(-t * 10) * env
      buffers[5][j] = 0.043 * Math.sin(half * note * tau * 1.5) * Math.exp(-half * 14)
    }
  }
  return buffers
}
// Preview imported audio with additive bands. This is not neural source separation.
function bands(samples: Float32Array, count: number) {
  const ids = indices(count),
    states = ids.map(() => 0),
    order = count === 2 ? [6, 0] : count === 4 ? [2, 0, 3, 1] : [2, 4, 0, 5, 3, 1]
  const out = Array.from({ length: 7 }, () => new Float32Array(0))
  order.forEach((i) => (out[i] = new Float32Array(samples.length)))
  const cutoff =
    count === 2 ? [0.08] : count === 4 ? [0.024, 0.19, 0.52] : [0.024, 0.065, 0.18, 0.33, 0.55]
  for (let i = 0; i < samples.length; i++) {
    let prev = 0
    for (let k = 0; k < count; k++) {
      const value = k === count - 1 ? samples[i] : (states[k] += cutoff[k] * (samples[i] - states[k]))
      out[order[k]][i] = value - prev
      prev = value
    }
  }
  return out
}
export function render(track: Track, count: number): Float32Array[] {
  if (track.stemAudio && count === track.count) return track.stemAudio
  if (track.audio) return bands(track.audio, count)
  const layers = synth(track)
  if (count < 6) {
    for (let i = 0; i < layers[0].length; i++) layers[3][i] += layers[4][i] + layers[5][i]
    if (count === 2) layers[6] = layers[3].map((v, i) => v + layers[1][i] + layers[2][i])
  }
  if (track.source) {
    const original = render(track.source, count)
    const [start, end] = track.region ?? [0, track.duration]
    for (const id of indices(count)) {
      const a = original[id],
        b = layers[id]
      const output = new Float32Array(Math.round(track.duration * rate))
      for (let i = 0; i < output.length; i++) {
        const s = i / rate,
          old = a[i % a.length],
          next = b[i % b.length]
        const fade = clamp(Math.min(s - start, end - s) * 24)
        output[i] =
          track.mode === 'cover'
            ? old * (1 - track.strength!) + next * track.strength!
            : track.mode === 'complete'
              ? s < track.source.duration
                ? old
                : next
              : track.mode === 'lego'
                ? old + 0.5 * fade * next
                : old * (1 - fade) + next * fade
      }
      layers[id] = output
    }
  }
  return layers
}
export class Player {
  context?: AudioContext
  private nodes: {
    source: AudioBufferSourceNode
    volume: GainNode
    pan: StereoPannerNode
    meter: AnalyserNode
    id: number
  }[] = []
  private scratch = new Float32Array(256)
  private origin = 0
  get position() {
    return (this.context?.currentTime ?? 0) - this.origin
  }
  get levels() {
    const values: number[] = []
    for (const node of this.nodes) {
      node.meter.getFloatTimeDomainData(this.scratch)
      values[node.id] = Math.max(...this.scratch)
    }
    return values
  }
  open() {
    const c = (this.context ??= new AudioContext({ sampleRate: rate }))
    void c.resume()
    return c
  }
  start(track: Track, count: number, offset: number, mix: Mix, master: number) {
    this.stop()
    const c = this.open(),
      buffers = render(track, count)
    for (const id of indices(count)) {
      const source = c.createBufferSource(),
        volume = c.createGain(),
        pan = c.createStereoPanner(),
        meter = c.createAnalyser()
      meter.fftSize = 256
      source.buffer = c.createBuffer(1, buffers[id].length, rate)
      source.buffer.getChannelData(0).set(buffers[id])
      source.loop = true
      source.connect(volume).connect(pan).connect(meter).connect(c.destination)
      this.nodes.push({ source, volume, pan, id, meter })
    }
    this.update(mix, master)
    const when = c.currentTime + 0.01
    this.origin = when - offset
    this.nodes.forEach(({ source }) => source.start(when, offset % source.buffer!.duration))
  }
  update(mix: Mix, master: number) {
    const ids = this.nodes.map((n) => n.id)
    for (const { volume, pan, id } of this.nodes) {
      volume.gain.value = gain(mix, id, ids) * master
      pan.pan.value = mix[id].pan
    }
  }
  stop() {
    for (const n of this.nodes) {
      n.source.stop()
      n.meter.disconnect()
    }
    this.nodes = []
  }
  dispose() {
    this.stop()
    void this.context?.close()
    this.context = undefined
  }
}
