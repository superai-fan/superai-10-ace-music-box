import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { stems, clamp, clock, colors, type T, type Region, type Track } from './domain'
interface Props {
  track: Track
  id?: number
  at: number
  region?: Region
  change?: (r: Region) => void
  seek: (s: number) => void
  t: T
}
// Deterministic, high-DPI simulated envelopes. Playback and seeking share the same timeline.
export default function Wave({ track, id, at, region, change, seek, t }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null),
    [hover, set] = useState<number>(),
    drag = useRef<number>()
  const main = id === undefined,
    duration = track.duration
  useEffect(() => {
    const el = canvas.current!
    if (!window.ResizeObserver) return
    function draw() {
      const { width: w, height: h } = el.getBoundingClientRect(),
        dpi = window.devicePixelRatio || 1
      el.width = w * dpi
      el.height = h * dpi
      const g = el.getContext('2d')
      if (!g) return
      g.scale(dpi, dpi)
      let seed = track.seed + 13 * (id ?? 9)
      const rnd = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        return seed / 4294967296
      }
      const steps = Math.floor(w / (main ? 2.55 : 1.65)),
        mid = h / 2
      const gradient = g.createLinearGradient(0, 0, 0, h)
      const color = main ? '#a3e635' : colors[id!]
      gradient.addColorStop(0, color)
      gradient.addColorStop(0.5, main ? '#cbff75' : color)
      gradient.addColorStop(1, color)
      g.fillStyle = gradient
      for (let i = 0; i < steps; i++) {
        const u = i / steps,
          x = u * w,
          p = u * 12,
          phase = p % 1
        const envelope =
          0.4 + 0.32 * Math.abs(Math.sin(p * 1.3 + track.seed)) + 0.23 * Math.sin(p * 6 + 1)
        let height = 0.19 + 0.78 * envelope
        if (id === 0)
          height =
            phase < 0.18 || phase > 0.9
              ? 0.04
              : Math.sin(phase * 3.14) ** 0.6 * (0.56 + 0.44 * Math.sin(p * 12) ** 2)
        if (id === 1) height = 0.12 + 0.85 * (1 - ((p * 3) % 1)) ** 4
        if (id === 2) height = 0.22 + 0.59 * Math.abs(Math.sin(p * 5.7))
        const samples = main ? track.audio : track.stemAudio?.[id!]
        if (samples) {
          height = 0.01
          const j = Math.floor(u * samples.length)
          for (let k = 0; k < 90; k++) height = Math.max(height, Math.abs(samples[j + k] || 0) * 2)
        }
        if (id === 0 && track.instrumental) height = 0
        const peak = Math.max(
            0.7,
            mid * clamp(height) * (0.42 + 0.58 * rnd()) * Math.min(1, u * 38, (1 - u) * 27),
          ),
          upper = peak * (0.73 + 0.27 * rnd())
        g.fillRect(x, mid - upper, main ? 1.65 : 1.15, upper + peak * (0.63 + 0.37 * rnd()))
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(el)
    return () => observer.disconnect()
  }, [track, id, main])
  function move(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect(),
      v = clamp((e.clientX - box.left) / box.width) * duration
    set(v)
    if (drag.current === undefined) return
    if (region && change && drag.current !== -1) {
      change(
        drag.current === 0
          ? [clamp(v, 0, region[1] - 0.1), region[1]]
          : [region[0], clamp(v, region[0] + 0.1, duration)],
      )
    } else seek(v)
  }
  return (
    <div
      className={'wave ' + (main ? 'big' : '')}
      role="slider"
      tabIndex={0}
      aria-label={(main ? '' : t(...stems[id]) + ' · ') + (track.audio ? t('波形 · 定位', 'Waveform · seek') : t('演示波形 · 定位', 'Demo waveform · seek'))}
      aria-valuetext={`${clock(at)} / ${clock(duration)}`}
      aria-valuenow={Math.round(at)}
      aria-valuemin={0}
      aria-valuemax={Math.ceil(duration)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          seek(clamp(at + (e.key === 'ArrowRight' ? 1 : -1), 0, duration))
        }
      }}
      onPointerDown={(e) => {
        drag.current = Number((e.target as HTMLElement).dataset.handle ?? -1)
        e.currentTarget.setPointerCapture(e.pointerId)
        move(e)
      }}
      onPointerMove={move}
      onLostPointerCapture={() => (drag.current = undefined)}
      onPointerLeave={() => set(undefined)}
    >
      {main && (
        <div className="ruler">
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i}>{clock((duration * i) / 6)}</span>
          ))}
        </div>
      )}
      <canvas ref={canvas} />
      {main && <div className="unplayed" style={{ left: `${(at / duration) * 100}%` }} />}
      {region && (
        <div
          className="region"
          style={{
            left: `${(region[0] / duration) * 100}%`,
            right: `${100 - (region[1] / duration) * 100}%`,
          }}
        >
          <i data-handle="0" />
          <i data-handle="1" />
        </div>
      )}
      <div className="needle" style={{ left: `${(at / duration) * 100}%` }} />
      {hover !== undefined && (
        <div className="hoverline" style={{ left: `${(hover / duration) * 100}%` }}>
          <span>{clock(hover)}</span>
        </div>
      )}
    </div>
  )
}
