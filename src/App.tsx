import { useState, useEffect, useRef } from 'react'
import {
  Activity,
  AudioLines,
  Boxes,
  Languages,
  PanelRightOpen,
  ScanLine,
  SlidersVertical,
  Settings as Gear,
} from 'lucide-react'
import { defaults, tabs, library, type Track, type Region, type T, type Mode, type Job, type JobInput } from './domain'
import { Dialog, Icon } from './Controls'
import Composer from './Composer'
import { BatchDialog, CommandPalette, PresetLibrary, useShortcuts } from './StudioTools'
import Sidebar from './Sidebar'
import Deck from './Deck'
import Settings, { emptySettings } from './Settings'
import licenses from '../THIRD_PARTY_LICENSES.txt?raw'
import * as bridge from './api/live'
const icons = [AudioLines, ScanLine, SlidersVertical, Boxes]
const initialJobs: Job[] = [
  { id: 2, mode: 'demucs', progress: 100, results: [library[0]] },
  { id: 1, mode: 'text2music', progress: 100, results: [library[0]] },
]
export default function App() {
  const [en, language] = useState(false),
    [tab, setTab] = useState(0),
    [mode, setMode] = useState<Mode>('text2music'),
    [p, set] = useState(defaults)
  const [config, configure] = useState(emptySettings),
    [modal, show] = useState(''),
    [live, setLive] = useState(false),
    [online, connected] = useState<'mock' | 'proxy'>(),
    [hidden, hide] = useState(false)
  const [tracks, list] = useState(library),
    [track, current] = useState(library[0]),
    [jobs, queue] = useState(initialJobs),
    [region, change] = useState<Region>([45, 90]),
    [count, setCount] = useState(4),
    [message, notify] = useState('')
  const nextId = useRef(6),
    jobId = useRef(3),
    t: T = (zh, english) => (en ? english : zh)
  const brand = t('SuperAI 音乐魔盒', 'SuperAI SonicBox Studio')
  useEffect(() => {
    document.title = brand
    document.documentElement.lang = en ? 'en' : 'zh-CN'
  }, [brand, en])
  useEffect(() => {
    if (message) {
      const timer = setTimeout(() => notify(''), 3000)
      return () => clearTimeout(timer)
    }
  }, [message])
  const liveJobs = useRef(new Map<number, AbortController>())
  useEffect(() => () => {
    for (const controller of liveJobs.current.values()) controller.abort()
    liveJobs.current.clear()
  }, [])
  useEffect(() => {
    connected(undefined)
    if (!live) return
    let stale = false
    bridge.health(config.bridgeBaseUrl).then(({ upstream }) => {
      if (!stale) connected(upstream)
    }).catch(() => {
      if (stale) return
      setLive(false)
      notify(t('本地桥接不可用，已切换到演示模式', 'Bridge offline · switched to Demo'))
    })
    return () => { stale = true }
  }, [live, config.bridgeBaseUrl])
  function view(i: number) {
    setTab(i)
    setMode(i === 1 ? 'repaint' : i === 2 ? 'demucs' : 'text2music')
  }
  useShortcuts(show, view)
  function select(s: Track, dest?: number) {
    current(s)
    change([s.duration * 0.25, s.duration * 0.5])
    setCount(s.count)
    if (dest !== undefined) view(dest)
  }
  function remove(id?: number) {
    if (id) liveJobs.current.get(id)?.abort()
    queue(old => old.filter(j => id ? j.id !== id : j.progress < 100))
  }
  async function runLive({ id, results: templates }: Job, input: JobInput,
    accepted: Promise<{ id: string }>, slot?: Promise<void>) {
    const controller = new AbortController()
    const { signal } = controller
    liveJobs.current.set(id, controller)
    const base = input.config.bridgeBaseUrl
    const update = (fields: Partial<Job>) => queue(old => old.map(j => j.id === id ? { ...j, ...fields } : j))
    try {
      const job = await accepted
      const cancel = () => void bridge.cancel(base, job.id).catch(() => notify(t('取消请求失败', 'Cancel request failed')))
      if (signal.aborted) { cancel(); return }
      signal.addEventListener('abort', cancel, { once: true })
      // Leave HTTP/1.1 connections available for cancellation and audio downloads.
      if (slot) await slot
      if (signal.aborted) return
      const result = await bridge.observe(base, job.id, signal, snapshot => {
        update({ progress: Math.min(99, snapshot.progress), stage: snapshot.logs.at(-1) })
      })
      update({ stage: t('解码音频', 'Decoding audio') })
      const results = await bridge.decodeResults(base, result, templates, signal)
      if (signal.aborted) return
      update({ progress: 100, results, stage: undefined })
      list(old => [...results, ...old])
      select(results[0])
    } catch (error) {
      if (signal.aborted) return
      update({ failed: true, retry: input })
      if (error instanceof bridge.BridgeUnavailable || error instanceof TypeError) {
        setLive(false)
        notify(t('连接已断开，已切换到演示模式。任务未重试。', 'Disconnected · switched to Demo. Job not retried.'))
      } else notify(t('实时任务失败，请检查桥接服务和音频', 'Live job failed. Check the bridge and audio.'))
    } finally { liveJobs.current.delete(id) }
  }
  function run() {
    if (live && !online) return
    if (live && mode !== 'text2music' && !track.asset && !track.file) {
      notify(t('请先导入音频或选择桥接生成的作品', 'Import audio or select a bridge take first'))
      return
    }
    if (tab === 3) {
      view(0)
      return
    }
    enqueue([snapshot(p, mode)])
  }
  function snapshot(params: typeof p, kind: Mode): JobInput {
    const { bridgeBaseUrl, demucsDevice, demucsDefaultModel } = config
    return { config: { bridgeBaseUrl, demucsDevice, demucsDefaultModel }, p: params, mode: kind, count, region, track, t }
  }
  function prepare({ p, mode, count, region, track }: JobInput): Job {
    const id = jobId.current++,
      batch = mode === 'demucs' ? 1 : p.batch,
      base = p.seed < 0 ? Math.floor(Math.random() * 100000) : p.seed
    const hash = [
      p.prompt,
      p.lyrics,
      p.model,
      p.steps,
      p.language,
      p.thinking,
      p.enabled ? p.adapter + p.scale : '',
    ]
      .join('')
      .split('')
      .reduce((a, b) => (31 * a + b.charCodeAt(0)) >>> 0, 0)
    const results = Array.from({ length: batch }, (_, i): Track => {
      const letter = String.fromCharCode(65 + i),
        suffix = ` ${String(id).padStart(2, '0')}${batch > 1 ? ' · ' + letter : ''}`
      const attrs = { id: nextId.current++, group: id, letter, count }
      if (mode === 'demucs')
        return {
          ...track,
          ...attrs,
          title: [track.title[0] + ` · ${count} 轨`, track.title[1] + ` · ${count} stems`],
        }
      const type =
        mode === 'text2music'
          ? ['新作品', 'New Track']
          : mode === 'cover'
            ? ['翻唱', 'Cover']
            : mode === 'complete'
              ? ['续写', 'Extended']
              : ['重绘', 'Repaint']
      return {
        ...attrs,
        mode,
        title: [type[0] + suffix, type[1] + suffix],
        seed: base + hash + i,
        art: (id + i) % 5,
        instrumental: p.instrumental,
        source: mode === 'text2music' ? undefined : track,
        region,
        strength: p.strength,
        bpm: p.bpm,
        key: p.key,
        time: p.time,
        duration:
          mode === 'text2music'
            ? p.duration
            : mode === 'complete'
              ? Math.min(600, track.duration + p.duration)
              : track.duration,
      }
    })
    if (live && online === 'mock') {
      for (const result of results) {
        result.simulated = true
        result.title = ['模拟 · ' + result.title[0], 'Mock · ' + result.title[1]]
      }
    }
    return { id, mode, progress: 0, results, remote: live, description: mode === 'text2music' ? p.prompt : undefined }
  }
  function enqueue(inputs: JobInput[], batch = false) {
    if (live && !online) {
      notify(t('正在连接桥接服务', 'Connecting to bridge'))
      return
    }
    const items = inputs.map(prepare)
    queue(old => [...items.slice().reverse(), ...old])
    hide(false)
    if (!live) return
    const accepted = batch ? bridge.submitBatch(inputs) : bridge.submit(inputs[0]).then(job => [job])
    const watchers: Promise<void>[] = []
    items.forEach((job, i) => {
      watchers.push(runLive(job, inputs[i], accepted.then(jobs => jobs[i]), watchers[i - 4]))
    })
  }
  function retry(job: Job) {
    if (!job.retry || !live || !online || config.bridgeBaseUrl !== job.retry.config.bridgeBaseUrl) {
      notify(t('请先重新连接原桥接服务', 'Reconnect to the original Live bridge first'))
      return
    }
    remove(job.id)
    enqueue([job.retry])
  }
  function batch(prompts: string[]) {
    if (live && !online) { notify(t('正在连接桥接服务', 'Connecting to bridge')); return }
    enqueue(prompts.map(prompt => snapshot({ ...p, prompt }, 'text2music')), true)
    view(0)
    close()
  }
  const active = jobs.filter((job) => !job.remote && job.progress < 100).at(-1)
  useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => {
      const progress = Math.min(100, active.progress + 5)
      queue((old) => old.map((j) => (j.id === active.id ? { ...j, progress } : j)))
      if (progress === 100) {
        list((old) => [...active.results, ...old])
        select(active.results[0])
      }
    }, 200)
    return () => clearTimeout(timer)
  }, [active])
  async function upload(file?: File) {
    if (!file) return
    let context: AudioContext | undefined
    try {
      context = new AudioContext({ sampleRate: 44100 })
      const buf = await context.decodeAudioData(await file.arrayBuffer())
      if (buf.duration < 0.3 || buf.duration > 600) throw Error()
      const title = file.name.replace(/\.[^.]+$/, ''),
        id = nextId.current++
      const item: Track = {
        ...library[0],
        id,
        seed: id,
        art: id % 5,
        title: [title, title],
        duration: buf.duration,
        file,
        audio: buf.getChannelData(0).slice(),
      }
      list((old) => [item, ...old])
      select(item)
    } catch {
      notify(t('请使用浏览器支持的音频文件（0.3–600 秒）', 'Choose supported audio (0.3–600 s)'))
    } finally {
      void context?.close()
    }
  }
  const close = () => show(''),
    settings = () => show('settings')
  return (
    <div className="app">
      <header>
        <div className="brand">
          <svg
            aria-hidden="true"
            viewBox="0 0 36 34"
            width="35"
            height="34"
            fill="none"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
          >
            <path d="M3 15v6M10 9v18M17 4v25M24 9v15M31 13v6" />
          </svg>
          {brand}
        </div>
        <nav aria-label={t('创作流程', 'Studio workflows')}>
          {tabs.map((pair, i) => {
            const I = icons[i]
            return (
              <button
                key={i}
                className={tab === i ? 'chosen' : ''}
                aria-pressed={tab === i}
                onClick={() => view(i)}
              >
                <I />
                {t(...pair)}
              </button>
            )
          })}
        </nav>
        <div className="tools">
          <div className="segmented mode">
            <button aria-pressed={!live} className={!live ? 'active' : ''} onClick={() => setLive(false)}>
              {t('演示', 'Demo')}
            </button>
            <button
              aria-pressed={live}
              className={live ? 'active' : ''}
              onClick={() => setLive(true)}
            >
              {t('实时', 'Live')}
            </button>
          </div>
          <button className="telemetry" onClick={settings}>
            <Activity />
            {live
              ? online
                ? online === 'mock' ? t('模拟桥接', 'Mock bridge') : t('已连接', 'Online')
                : t('未连接', 'Offline')
              : t('本地就绪', 'Local ready')}
          </button>
          <button className="language" aria-pressed={en} aria-label="中文 / EN" onClick={() => language(!en)}>
            <Languages />
            <span className={!en ? 'bright' : ''}>中文</span> /{' '}
            <span className={en ? 'bright' : ''}>EN</span>
          </button>
          <Icon title={t('设置', 'Settings')} onClick={settings}>
            <Gear />
          </Icon>
          {hidden && (
            <Icon title={t('展开侧栏', 'Show sidebar')} onClick={() => hide(false)}>
              <PanelRightOpen />
            </Icon>
          )}
        </div>
      </header>
      <div className={'workspace ' + (hidden ? 'collapsed' : '')}>
        <Composer tools={show}
          {...{ t, p, set, tab, mode, setMode, track, region, count, setCount, upload, run, live }}
        />
        <Deck
          key={track.id}
          {...{ t, track, count, setCount, change, select, notify }}
          format={p.format}
          takes={track.group ? tracks.filter((s) => s.group === track.group) : []}
          region={mode === 'repaint' || mode === 'lego' ? region : undefined}
          next={(dir) => select(tracks[(tracks.indexOf(track) + dir + tracks.length) % tracks.length])}
        />
        {!hidden && (
          <Sidebar
            {...{ jobs, tracks, track, t, select, upload }}
            hide={() => hide(true)}
            remove={remove} retry={retry}
          />
        )}
      </div>
      <footer>
        <span>
          <i />
          {live ? t('实时模式', 'Live mode') : t('离线演示模式', 'Offline demo')}
        </span>
        <span>
          {t('开源致谢', 'Powered by')} · ACE-Music/ACE-Step-1.5 (MIT) + facebookresearch/demucs (MIT)
        </span>
        <button onClick={() => show('about')}>{t('关于与许可', 'About & Licenses')}</button>
      </footer>
      {modal === 'commands' && (
        <CommandPalette {...{ t, close, view }} open={show} clear={() => remove()} />
      )}
      {modal === 'batch' && <BatchDialog {...{ t, p, live, close }} submit={batch} />}
      {modal === 'presets' && (
        <PresetLibrary {...{ t, close, p }} base={live ? config.bridgeBaseUrl : undefined}
          apply={params => {
            set({ ...params, slot: p.slot, adapter: p.adapter, enabled: p.enabled, scale: p.scale,
              strength: p.strength, overlap: p.overlap, shifts: p.shifts })
            view(0)
          }} />
      )}
      {modal === 'settings' && (
        <Settings
          {...{ t, config, close, live }}
          save={(v) => {
            configure(v)
            close()
            notify(t('设置已保存', 'Settings saved'))
          }}
        />
      )}
      {modal === 'about' && (
        <Dialog title={t('关于与许可', 'About & Licenses')} {...{ t, close }}>
          <div className="dialog-body">
            <h2>{brand}</h2>
            <pre className="whitespace-pre-wrap text-xs leading-5">{licenses}</pre>
          </div>
        </Dialog>
      )}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </div>
  )
}
