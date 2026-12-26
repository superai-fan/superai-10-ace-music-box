import { useState } from 'react'
import {
  AudioLines,
  CheckCircle2,
  Ellipsis,
  FolderOpen,
  Layers3,
  ListChecks,
  LoaderCircle,
  PanelRightClose,
  Plus,
  ScanLine,
  Search,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import { art, clock, modes, type Track, type T, type Job } from './domain'
import { Icon } from './Controls'
interface Props {
  t: T
  jobs: Job[]
  tracks: Track[]
  track: Track
  select: (s: Track, tab?: number) => void
  remove: (id?: number) => void
  retry: (job: Job) => void
  hide: () => void
  upload: (file?: File) => void
}
export default function Sidebar({ t, jobs, tracks, track, select, remove, retry, hide, upload }: Props) {
  const [query, set] = useState(''),
    [searching, search] = useState(false),
    [menu, open] = useState<number>()
  const busy = jobs.filter((j) => !j.remote && j.progress < 100),
    shown = tracks.filter((s) =>
      t(...s.title)
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
  return (
    <aside className="side">
      <section className="panel queue">
        <div className="heading">
          <h2>
            <ListChecks />
            {t('任务队列', 'Task Queue')}
            <span className="badge">{jobs.length}</span>
          </h2>
          <div className="flex gap-1">
            <Icon title={t('清除已完成', 'Clear completed')} onClick={() => remove()}>
              <Trash2 />
            </Icon>
            <Icon title={t('收起侧栏', 'Collapse sidebar')} onClick={hide}>
              <PanelRightClose />
            </Icon>
          </div>
        </div>
        <div className="jobs scroll">
          {!jobs.length && <small>{t('暂无任务', 'No jobs yet')}</small>}
          {jobs.map((job) => {
            const done = job.progress === 100,
              running = !job.failed && (job.remote ? !done && job.progress > 0 : job === busy[busy.length - 1]),
              demucs = job.mode === 'demucs',
              Symbol = demucs ? Layers3 : AudioLines
            const stage = job.failed ? t('失败', 'Failed') : job.stage || (done
              ? t('已完成', 'Completed')
              : !running
                ? t('排队中', 'Queued')
                : job.progress < 20
                  ? t('准备中', 'Preparing')
                  : job.progress < 80
                    ? demucs
                      ? t('分离中', 'Separating')
                      : t('生成中', 'Generating')
                    : t('混音中', 'Mixing'))
            return (
              <div key={job.id} className={'job ' + (job.failed ? 'failed' : demucs ? 'blue' : '')}>
                <button
                  className="job-name"
                  onClick={() => {
                    if (done) select(job.results[0])
                  }}
                  disabled={!done}
                >
                  <Symbol />
                  {t(...modes[job.mode])}
                  <span>#{String(job.id).padStart(3, '0')}</span>
                </button>
                <div className="job-status">
                  {done ? <CheckCircle2 /> : running ? <LoaderCircle className="animate-spin" /> : null}
                  {stage}
                </div>
                <div className="sub" title={job.description}>
                  {job.description || t(...job.results[0].title)} · {demucs ? 'Demucs v4' : 'ACE-Step 1.5'}
                </div>
                {job.failed && job.retry && (
                  <button className="cancel" onClick={() => retry(job)}>
                    <RotateCcw /> {t('重试', 'Retry')}
                  </button>
                )}
                {!done && !job.failed && (
                  <button
                    className="cancel"
                    aria-label={t('取消任务', 'Cancel job')}
                    onClick={() => remove(job.id)}
                  >
                    <X size={14} />
                  </button>
                )}
                <div
                  className="progress"
                  role="progressbar"
                  aria-label={stage}
                  aria-valuenow={job.progress}
                >
                  <i style={{ width: `${job.progress}%` }} />
                </div>
                <span className="percent">{job.progress}%</span>
              </div>
            )
          })}
        </div>
      </section>
      <section className="panel library">
        <div className="heading">
          <h2>
            <FolderOpen />
            {t('作品库', 'Library')}
            <span className="badge">{tracks.length}</span>
          </h2>
          <Icon
            title={t('搜索', 'Search')}
            onClick={() => {
              search(!searching)
              set('')
            }}
          >
            {searching ? <X /> : <Search />}
          </Icon>
        </div>
        {searching && (
          <input
            className="search"
            autoFocus
            value={query}
            placeholder={t('搜索作品', 'Find a track')}
            onChange={(e) => set(e.target.value)}
          />
        )}
        <div className="scroll take-list">
          {!shown.length && <small>{t('未找到音轨', 'No tracks found')}</small>}
          {shown.map((s) => (
            <div key={s.id} className={'take ' + (s.id === track.id ? 'selected' : '')}>
              <button
                className="take-name"
                onClick={() => {
                  select(s)
                  open(undefined)
                }}
              >
                <div className="cover" style={{ backgroundImage: art(s) }} />
                <span className="min-w-0">
                  <strong className="block truncate">{t(...s.title)}</strong>
                  <small>
                    {clock(s.duration)}
                    <i /> {s.bpm} BPM
                  </small>
                </span>
              </button>
              {s.id === track.id && <AudioLines size={17} className="text-lime" />}
              <Icon
                title={t('更多', 'More') + ' ' + t(...s.title)}
                onClick={() => open(menu === s.id ? undefined : s.id)}
              >
                <Ellipsis />
              </Icon>
              {menu === s.id && (
                <div className="quick">
                  <button
                    onClick={() => {
                      select(s, 1)
                      open(undefined)
                    }}
                  >
                    <ScanLine />
                    {t('发送至重绘', 'Repaint')}
                  </button>
                  <button
                    onClick={() => {
                      select(s, 2)
                      open(undefined)
                    }}
                  >
                    <Layers3 />
                    {t('发送至分轨', 'Demucs')}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
        <label className="import">
          <Plus />
          {t('导入音频', 'Import audio')}
          <input
            type="file"
            aria-label={t('导入音频', 'Import audio')}
            accept="audio/*,.flac"
            onChange={(e) => {
              upload(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
      </section>
    </aside>
  )
}
