import { render, rate } from './audio'
import { indices, gain, clamp, type Mix, type Track } from './domain'
function waveHeader(size: number) {
  const buf = new ArrayBuffer(44),
    view = new DataView(buf)
  const str = (at: number, s: string) => [...s].forEach((x, i) => view.setUint8(at + i, x.charCodeAt(0)))
  str(0, 'RIFF')
  str(8, 'WAVEfmt ')
  str(36, 'data')
  for (const [i, x] of [
    [4, size + 36],
    [16, 16],
    [24, rate],
    [28, rate * 6],
    [40, size],
  ])
    view.setUint32(i, x, true)
  for (const [i, x] of [
    [20, 1],
    [22, 2],
    [32, 6],
    [34, 24],
  ])
    view.setUint16(i, x, true)
  return buf
}
// FLAC STREAMINFO + independent, verbatim 24-bit stereo subframes (RFC 9639).
function flacHeader(samples: number) {
  const bytes = new Uint8Array(42)
  bytes.set([102, 76, 97, 67, 128, 0, 0, 34, 16, 0, 16, 0])
  const view = new DataView(bytes.buffer)
  view.setUint32(18, (rate << 12) | (1 << 9) | (23 << 4))
  view.setUint32(22, samples)
  return bytes
}
function crc(bytes: Uint8Array, width: number, poly: number) {
  let value = 0
  const high = 1 << (width - 1),
    mask = 2 * high - 1
  for (const x of bytes) {
    value ^= x << (width - 8)
    for (let j = 0; j < 8; j++) value = ((value << 1) ^ (value & high ? poly : 0)) & mask
  }
  return value
}
function flacFrame(n: number, left: Float32Array, right: Float32Array) {
  const index =
    n < 128
      ? [n]
      : n < 2048
        ? [192 | (n >> 6), 128 | (n & 63)]
        : [224 | (n >> 12), 128 | ((n >> 6) & 63), 128 | (n & 63)]
  const size = left.length - 1,
    header = new Uint8Array([255, 248, 112, 16, ...index, size >> 8, size & 255])
  const bytes = new Uint8Array(header.length + 5 + 6 * left.length)
  bytes.set(header)
  let pos = header.length
  bytes[pos++] = crc(header, 8, 7)
  for (const channel of [left, right]) {
    bytes[pos++] = 2
    for (const x of channel) {
      const v = Math.round(clamp(x, -1, 1) * 8388607)
      bytes[pos++] = v >> 16
      bytes[pos++] = v >> 8
      bytes[pos++] = v
    }
  }
  const sum = crc(bytes.subarray(0, pos), 16, 0x8005)
  bytes[pos++] = sum >> 8
  bytes[pos] = sum
  return bytes
}
export async function encode(
  track: Track,
  count: number,
  mix: Mix,
  master: number,
  format: string,
  solo?: number,
) {
  const layers = render(track, count),
    length = Math.round(track.duration * rate),
    ids = indices(count)
  const mp3 =
    format === 'mp3' ? new (await import('@breezystack/lamejs')).Mp3Encoder(2, rate, 320) : null
  const parts: BlobPart[] = mp3 ? [] : [format === 'wav' ? waveHeader(length * 6) : flacHeader(length)]
  const gains = (solo === undefined ? ids : [solo]).map((i) => {
    const angle = ((1 + mix[i].pan) * Math.PI) / 4,
      g = solo === undefined ? gain(mix, i, ids) * master : 10 ** (mix[i].gain / 20)
    return { layer: layers[i], l: g * Math.cos(angle), r: g * Math.sin(angle) }
  })
  for (let start = 0; start < length; start += 4096) {
    const size = Math.min(4096, length - start),
      left = new Float32Array(size),
      right = new Float32Array(size)
    for (const { layer, l, r } of gains)
      for (let j = 0; j < size; j++) {
        const sample = layer[(start + j) % layer.length]
        left[j] += sample * l
        right[j] += sample * r
      }
    if (mp3) {
      const pcm = (a: Float32Array) => Int16Array.from(a, (x) => clamp(x, -1, 1) * 32767)
      parts.push(new Uint8Array(mp3.encodeBuffer(pcm(left), pcm(right))))
    } else if (format === 'flac') parts.push(flacFrame(start / 4096, left, right))
    else {
      const bytes = new Uint8Array(size * 6)
      let p = 0
      for (let i = 0; i < size; i++)
        for (const v of [left[i], right[i]]) {
          const x = Math.round(clamp(v, -1, 1) * 8388607)
          bytes[p++] = x
          bytes[p++] = x >> 8
          bytes[p++] = x >> 16
        }
      parts.push(bytes)
    }
    if (start % 524288 === 0) await new Promise((r) => setTimeout(r, 0))
  }
  if (mp3) parts.push(new Uint8Array(mp3.flush()))
  return new Blob(parts, { type: mp3 ? 'audio/mpeg' : `audio/${format}` })
}
