import { useState, useEffect, useRef, type CSSProperties } from 'react'
import {
  AudioLines,
  ChevronDown,
  Download,
  Drum,
  Guitar,
  Headphones,
  Mic2,
  Music2,
  Pause,
  Piano,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersVertical,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react'
import {
  type T,
  type Track,
  type Region,
  indices,
  keyName,
  stems,
  art,
  clock,
  colors,
  freshMix,
  clamp,
  gain,
} from './domain'
import { Player } from './audio'
import { Icon, Range, Select, Dialog } from './Controls'
import Wave from './Wave'
interface Props {
  t: T
  track: Track
  count: number
  setCount: (v: number) => void
  region?: Region
  change: (r: Region) => void
  next: (dir: number) => void
  select: (s: Track) => void
  takes: Track[]
  notify: (message: string) => void
  format: string
}
const signs = [Mic2, Drum, Guitar, AudioLines, Guitar, Piano, Music2]
const level = (v: number) => (v > 0.0001 ? Math.round(clamp(1 + (20 * Math.log10(v)) / 50) * 100) : 0)
export default function Deck({
  track,
  t,
  count,
  setCount,
  region,
  change,
  next,
  select,
  takes,
  notify,
  format,
}: Props) {
  const [player] = useState(() => new Player()),
    [mix, setMix] = useState(freshMix),
    [master, volume] = useState(0.8)
  const [at, time] = useState(track.id === 0 ? 43 : 0),
    [playing, play] = useState(false),
    [loop, repeat] = useState(false),
    [levels, meter] = useState<number[]>([])
  const [output, show] = useState<number>(),
    [fmt, setFmt] = useState('wav'),
    [busy, setBusy] = useState(false)
  const ids = indices(count),
    pos = useRef(at)
  pos.current = at
  const seek = (s: number) => {
    time(s)
    if (playing) player.start(track, count, s, mix, master)
  }
  const toggle = () => {
    if (playing) {
      player.stop()
      play(false)
      meter([])
    } else {
      try {
        const offset = at >= track.duration ? 0 : at
        player.start(track, count, offset, mix, master)
        play(true)
      } catch {
        notify(t('无法启动音频设备', 'Could not start audio device'))
      }
    }
  }
  useEffect(() => () => player.dispose(), [player])
  useEffect(() => {
    player.update(mix, master)
  }, [mix, master, player])
  useEffect(() => {
    if (playing) player.start(track, count, pos.current, mix, master)
  }, [count])
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      if (player.position >= track.duration) {
        if (loop) seek(0)
        else {
          player.stop()
          play(false)
          time(0)
          meter([])
        }
      } else {
        time(Math.max(0, player.position))
        meter(player.levels)
      }
    }, 50)
    return () => clearInterval(timer)
  }, [playing, loop, player, track, count, mix, master])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.code === 'Space' && e.target === document.body && !document.querySelector('[role=dialog]')) {
        e.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const openExport = (stem = -1) => {
    setFmt(['flac', 'mp3'].includes(format) ? format : 'wav')
    show(stem)
  }
  async function save() {
    setBusy(true)
    try {
      const { encode } = await import('./export')
      const blob = await encode(track, count, mix, master, fmt, output === -1 ? undefined : output)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${t(...track.title)}-${output === -1 ? 'mix' : stems[output!][1]}.${fmt}`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
      show(undefined)
    } catch {
      notify(t('导出失败', 'Export failed'))
    } finally {
      setBusy(false)
    }
  }
  const loud = Math.max(0, ...ids.map((i) => levels[i] || 0)),
    name = t(...track.title)
  return (
    <main className="stage">
      <section className="panel player">
        <div
          className="hero"
          style={{
            backgroundImage: `linear-gradient(90deg,rgba(10,13,17,.96),rgba(10,13,17,.58) 34%,transparent 74%),linear-gradient(0deg,#101217,transparent 35%),${art(track)}`,
          }}
        >
          <div className="hero-text">
            <span className="eyebrow">
              <AudioLines />
              {t('当前音轨', 'CURRENT TRACK')}
            </span>
            <h1 title={name}>{name}</h1>
            <div className="meta">
              <span>{track.bpm} BPM</span>
              <i />
              {keyName(track.key, t)}
              <i />
              {track.time}
              <i />
              44.1 kHz
            </div>
          </div>
          <button className="secondary export" onClick={() => openExport()}>
            <Download />
            {t('导出', 'Export')}
            <ChevronDown size={13} />
          </button>
          {takes.length > 1 && (
            <div className="variations">
              {takes.map((v) => (
                <button
                  key={v.id}
                  className={v.id === track.id ? 'active' : ''}
                  onClick={() => select(v)}
                >
                  {v.letter}
                </button>
              ))}
            </div>
          )}
        </div>
        <Wave {...{ track, at, t, region, change, seek }} />
        <div className="transport">
          <div className="clock">
            <b>{clock(at)}</b> / {clock(track.duration)}
          </div>
          <div className="flex items-center controls">
            <Icon active={loop} title={t('循环', 'Loop')} onClick={() => repeat(!loop)}>
              <Repeat />
            </Icon>
            <Icon title={t('上一首', 'Previous')} onClick={() => next(-1)}>
              <SkipBack fill="currentColor" />
            </Icon>
            <button
              className="play"
              aria-label={playing ? t('暂停', 'Pause') : t('播放', 'Play')}
              onClick={toggle}
            >
              {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
            </button>
            <Icon title={t('下一首', 'Next')} onClick={() => next(1)}>
              <SkipForward fill="currentColor" />
            </Icon>
            <Icon title={t('回到起点', 'Rewind')} onClick={() => seek(0)}>
              <RotateCcw />
            </Icon>
          </div>
          <div className="volume">
            <Icon title={t('主静音', 'Mute output')} onClick={() => volume(master ? 0 : 0.8)}>
              {master ? <Volume2 /> : <VolumeX />}
            </Icon>
            <Range label={t('音量', 'Volume')} value={master} change={volume} />
          </div>
        </div>
      </section>
      <section className="panel mixer">
        <div className="heading">
          <h2>
            <SlidersVertical />
            {t('分轨混音台', 'Stem Mixer')}
            <span className="badge">
              {track.simulated ? 'Mock' : track.audio && !(track.stemAudio && track.count === count)
                ? t('频段预览', 'Band preview') : 'Demucs v4'}
            </span>
          </h2>
          <div className="flex items-center gap-2">
            <div className="segmented">
              {[4, 6, 2].map((n) => (
                <button key={n} aria-pressed={count === n} className={count === n ? 'active' : ''} onClick={() => setCount(n)}>
                  {n === 2 ? t('伴奏', 'Karaoke') : n + t(' 轨', ' stems')}
                </button>
              ))}
            </div>
            <Icon title={t('重置混音', 'Reset mix')} onClick={() => setMix(freshMix())}>
              <RotateCcw />
            </Icon>
          </div>
        </div>
        <div className="strips scroll">
          {ids.map((i) => {
            const s = mix[i],
              label = t(...stems[i]),
              Sign = signs[i],
              color = colors[i]
            const patch = (changes: Partial<typeof s>) =>
              setMix(mix.map((m, j) => (i === j ? { ...m, ...changes } : m)))
            return (
              <div
                key={i}
                className={'strip ' + (gain(mix, i, ids) ? '' : 'silent')}
                style={{ '--stem': color } as CSSProperties}
              >
                <span className="instrument">
                  <Sign />
                </span>
                <strong>{label}</strong>
                <div className="ms">
                  {(['mute', 'solo'] as const).map((k, j) => (
                    <button
                      key={k}
                      aria-pressed={s[k]}
                      aria-label={label + ' ' + (j ? t('独奏', 'Solo') : t('静音', 'Mute'))}
                      onClick={() => patch({ [k]: !s[k] })}
                    >
                      {j ? 'S' : 'M'}
                    </button>
                  ))}
                </div>
                <Wave {...{ id: i, at, track, seek, t }} />
                <label
                  className="pan"
                  title={`${label} ${t('声像', 'Pan')} ${s.pan}`}
                  onDoubleClick={() => patch({ pan: 0 })}
                >
                  <i style={{ transform: `rotate(${s.pan * 135}deg)` }} />
                  <input
                    type="range"
                    aria-label={label + ' ' + t('声像', 'Pan')}
                    min={-1}
                    max={1}
                    step={0.01}
                    value={s.pan}
                    onChange={(e) => patch({ pan: +e.target.value })}
                  />
                </label>
                <div className="fader">
                  <Range
                    label={label + ' dB'}
                    value={s.gain}
                    min={-40}
                    max={6}
                    step={0.5}
                    change={(v) => patch({ gain: v })}
                    color={color}
                  />
                  <div className="level">
                    <i style={{ width: `${level(levels[i])}%` }} />
                  </div>
                </div>
                <span className="db">{s.gain.toFixed(1)} dB</span>
                <Icon title={t('导出', 'Export') + ' ' + label} onClick={() => openExport(i)}>
                  <Download />
                </Icon>
              </div>
            )
          })}
        </div>
        <div className="master">
          <Headphones />
          {t('主输出', 'Master')}
          <div className="stereo">
            {[0, 1].map((n) => (
              <div key={n} className="level">
                <i style={{ width: `${level(loud * (1 - 0.08 * n))}%` }} />
              </div>
            ))}
          </div>
          <span>{loud ? (20 * Math.log10(loud)).toFixed(1) : '−∞'} dB</span>
          <button onClick={() => openExport()}>
            <Waves />
            {t('导出混音', 'Mixdown')}
          </button>
        </div>
      </section>
      {output !== undefined && (
        <Dialog
          t={t}
          title={t('导出音频', 'Export audio')}
          close={() => {
            if (!busy) show(undefined)
          }}
        >
          <div className="dialog-body">
            <h2>
              {name} · {output === -1 ? t('混音', 'Mix') : t(...stems[output])}
            </h2>
            <Select
              label={t('输出格式', 'Output format')}
              value={fmt}
              change={setFmt}
              options={[
                ['wav', t('WAV · 24 位', 'WAV · 24-bit')],
                ['flac', t('FLAC · 24 位', 'FLAC · 24-bit')],
                ['mp3', 'MP3 · 320 kbps'],
              ]}
            />
            <button disabled={busy} className="primary" onClick={save}>
              <Download />
              {busy ? t('正在编码…', 'Encoding…') : t('下载音频', 'Download audio')}
            </button>
          </div>
        </Dialog>
      )}
    </main>
  )
}
