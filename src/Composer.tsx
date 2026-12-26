import { useState } from 'react'
import {
  ArrowUpFromLine,
  AudioLines,
  BrainCircuit,
  BookMarked,
  Keyboard,
  ListPlus,
  ChevronDown,
  Cpu,
  Dices,
  ListMusic,
  Plus,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  WandSparkles,
} from 'lucide-react'
import {
  type T,
  type Params,
  type Mode,
  type Track,
  type Region,
  defaults,
  keys,
  keyName,
  presets,
  lines,
  modes,
  clock,
} from './domain'
import { Icon, Numeric, Range, Select, Toggle } from './Controls'
interface Props {
  t: T
  tab: number
  p: Params
  set: (p: Params) => void
  mode: Mode
  setMode: (v: Mode) => void
  track: Track
  region: Region
  count: number
  setCount: (v: number) => void
  upload: (file?: File) => void
  tools: (name: string) => void
  run: () => void
  live: boolean
}
const models = ['acestep-v15-turbo', 'acestep-v15-base']
export default function Composer({
  t,
  tab,
  p,
  set,
  mode,
  setMode,
  track,
  region,
  count,
  setCount,
  upload,
  run,
  tools,
  live,
}: Props) {
  const [sample, sampleAt] = useState(0),
    [adapter, choose] = useState('Analog Dreams'),
    [slots, store] = useState([models[0], models[1], ''])
  const put = (values: Partial<Params>) => set({ ...p, ...values })
  const number = (
    label: string,
    k: 'bpm' | 'duration' | 'steps' | 'seed' | 'batch' | 'shifts',
    min: number,
    max: number,
  ) => <Numeric {...{ label, min, max }} value={p[k]} change={(v) => put({ [k]: v })} />
  const model = (
    <Select
      label={t('扩散模型', 'DiT model')}
      value={p.model}
      options={models}
      change={(model) => put({ model, steps: model === models[0] ? 8 : 32 })}
    />
  )
  const adapters: [string, string][] = [
    ['Analog Dreams', t('模拟幻梦', 'Analog Dreams')],
    ['Velvet Keys', t('丝绒琴键', 'Velvet Keys')],
    ['Future Bass', t('未来贝斯', 'Future Bass')],
  ]
  const adapterLabel = adapters.find(([id]) => id === p.adapter)?.[1] ?? p.adapter
  const prompt = p.prompt ?? t(...presets[0])
  const lyrics = p.lyrics ?? t(...lines)
  const section = (name: string) => {
    put({ lyrics: (lyrics.trimEnd() + '\n\n[' + name + ']\n').trimStart() })
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLTextAreaElement>('#lyrics')
      if (el) {
        el.focus()
        el.scrollTop = el.scrollHeight
      }
    })
  }
  const captions = [
    t('创作面板', 'Composer'),
    t('音频编辑', 'Audio editor'),
    t('音轨分离', 'Stem separation'),
    t('模型管理', 'Model manager'),
  ]
  const thinking = t('5Hz 思考模式', '5Hz Thinking')
  return (
    <aside className="panel composer">
      <div className="heading">
        <h2>
          <SlidersHorizontal />
          {captions[tab]}
        </h2>
        <div className="flex gap-1">
          <Icon title={t('快捷键与命令面板', 'Quick Shortcuts & Command Palette')} onClick={() => tools('commands')}>
            <Keyboard />
          </Icon>
          <Icon
            title={t('重置参数', 'Reset controls')}
            onClick={() => {
              set(defaults)
              sampleAt(0)
              choose('Analog Dreams')
            }}
          >
            <RotateCcw />
          </Icon>
        </div>
      </div>
      <div className="composer-body scroll">
        {tab === 0 && (
          <div className="composer-tools">
            <button className="secondary" onClick={() => tools('presets')}><BookMarked />{t('预设库', 'Presets')}</button>
            <button className="secondary" onClick={() => tools('batch')}><ListPlus />{t('批量生成', 'Batch generate')}</button>
          </div>
        )}
        {tab === 3 ? (
          <>
            <div className="section-label">
              <Cpu />
              {t('本地模型槽位', 'Local model slots')}
            </div>
            {slots.map((name, i) => (
              <button
                className={'slot ' + (p.slot === i + 1 ? 'current' : '')}
                key={i}
                onClick={() =>
                  put({ slot: i + 1, model: name || p.model, steps: name === models[0] ? 8 : 32 })
                }
              >
                0{i + 1}
                <span>{name || t('空闲', 'Empty')}</span>
              </button>
            ))}
            {model}
            <button
              className="secondary wide"
              onClick={() => store(slots.map((s, i) => (p.slot === i + 1 ? p.model : s)))}
            >
              {t('加载至槽位', 'Load into slot')} {p.slot}
            </button>
            <div className="section-label">LoRA {t('适配器', 'adapter')}</div>
            <Select
              label={t('风格', 'Style')}
              value={adapter}
              options={adapters}
              change={choose}
            />
            <button
              className="secondary wide"
              onClick={() => put({ adapter: p.adapter ? '' : adapter, enabled: !p.adapter })}
            >
              {p.adapter ? t('卸载', 'Unload') + ' ' + adapterLabel : t('加载适配器', 'Load adapter')}
            </button>
            {p.adapter && (
              <>
                <div className="line">
                  {adapterLabel}
                  <Toggle label="LoRA" value={p.enabled} change={() => put({ enabled: !p.enabled })} />
                </div>
                <div className="line">
                  {t('权重', 'Scale')}
                  <b>{p.scale.toFixed(2)}</b>
                </div>
                <Range label="LoRA" value={p.scale} change={(scale) => put({ scale })} max={2} />
              </>
            )}
            <small>
              {t('演示模式使用模拟模型和适配器。', 'Demo uses simulated models and adapters.')}
            </small>
          </>
        ) : (
          <>
            {tab === 1 && (
              <Select
                label={t('任务类型', 'Task type')}
                value={mode}
                options={(['repaint', 'cover', 'lego', 'complete'] as const).map(
                  (k) => [k, t(...modes[k])] as const,
                )}
                change={(v) => setMode(v as Mode)}
              />
            )}
            {(tab === 1 || tab === 2) && (
              <>
                <label
                  className="drop"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault()
                    upload(e.dataTransfer.files[0])
                  }}
                >
                  <ArrowUpFromLine />
                  {t('拖放或选择参考音频', 'Drop or choose reference audio')}
                  <small>MP3 / WAV / FLAC</small>
                  <input
                    aria-label={t('参考音频', 'Reference audio')}
                    type="file"
                    accept="audio/*,.flac"
                    onChange={(e) => upload(e.target.files?.[0])}
                  />
                </label>
                <div className="line truncate">
                  <ListMusic /> {t(...track.title)} · {clock(track.duration)}
                </div>
              </>
            )}
            {tab === 2 ? (
              <>
                <Select
                  label={t('分轨配置', 'Stem layout')}
                  value={count}
                  options={[
                    ['4', 'htdemucs · 4'],
                    ['6', 'htdemucs_6s · 6'],
                    ['2', t('卡拉 OK · 2', 'Karaoke · 2')],
                  ]}
                  change={(v) => setCount(+v)}
                />
                {number(t('平移次数', 'Shifts'), 'shifts', 1, 10)}
                <div className="line">
                  {t('片段重叠', 'Overlap')}
                  <b>{p.overlap.toFixed(2)}</b>
                </div>
                <Range
                  label={t('重叠', 'Overlap')}
                  value={p.overlap}
                  max={0.95}
                  change={(overlap) => put({ overlap })}
                />
                <small>
                  {t(
                    '离线演示使用合成音轨或本地频段模拟分离，真实分轨需要连接 Demucs。',
                    'Offline previews use synthesized parts or frequency bands. Real separation requires Demucs.',
                  )}
                </small>
              </>
            ) : (
              <>
                {mode === 'cover' && (
                  <>
                    <div className="line">
                      {t('翻唱强度', 'Cover strength')}
                      <b>{p.strength.toFixed(2)}</b>
                    </div>
                    <Range
                      label={t('翻唱强度', 'Cover strength')}
                      value={p.strength}
                      change={(strength) => put({ strength })}
                    />
                  </>
                )}
                {(mode === 'repaint' || mode === 'lego') && (
                  <div className="cyan-note">
                    {t('拖动波形选区', 'Drag waveform handles')} · {clock(region[0])} –{' '}
                    {clock(region[1])}
                  </div>
                )}
                <div className="editor-group">
                  <div className="line">
                    <label htmlFor="prompt">{t('音乐描述', 'Music prompt')}</label>
                    <div className="actions">
                      <button
                        onClick={() => {
                          const next = (sample + 1) % presets.length
                          sampleAt(next)
                          put({ prompt: t(...presets[next]), bpm: [120, 82, 105][next] })
                        }}
                      >
                        <Dices />
                        {t('灵感', 'Inspire')}
                      </button>
                      <button
                        className="accent"
                        onClick={() =>
                          put({
                            prompt: (
                              prompt.trim() +
                              t(
                                ' 宽广立体声，细腻混响，渐进式编曲。',
                                ' Wide stereo, soft reverb, evolving arrangement.',
                              )
                            ).slice(0, 500),
                            lyrics: lyrics.includes('[Verse]') ? lyrics : '[Verse]\n' + lyrics,
                          })
                        }
                      >
                        <WandSparkles />
                        {t('优化', 'Enhance')}
                      </button>
                    </div>
                  </div>
                  <div className="editor">
                    <textarea
                      id="prompt"
                      maxLength={500}
                      value={prompt}
                      onChange={(e) => put({ prompt: e.target.value })}
                    />
                    <small>{prompt.length} / 500</small>
                  </div>
                </div>
                <div className="editor-group lyric">
                  <div className="line">
                    <label htmlFor="lyrics">{t('歌词', 'Lyrics')}</label>
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      {t('纯音乐', 'Instrumental')}
                      <Toggle
                        label={t('纯音乐', 'Instrumental')}
                        value={p.instrumental}
                        change={() => put({ instrumental: !p.instrumental })}
                      />
                    </div>
                  </div>
                  {!p.instrumental && (
                    <div className="editor">
                      <textarea
                        id="lyrics"
                        value={lyrics}
                        onChange={(e) => put({ lyrics: e.target.value })}
                      />
                      <div className="chips">
                        {['Intro', 'Verse', 'Chorus', 'Bridge'].map((name, i) => (
                          <button key={name} onClick={() => section(name)}>
                            <Plus size={10} />
                            {t(['前奏', '主歌', '副歌', '桥段'][i], name)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                <div className="thinking line">
                  <span>
                    <BrainCircuit />
                    {thinking}
                  </span>
                  <Toggle
                    label={thinking}
                    value={p.thinking}
                    change={() => put({ thinking: !p.thinking })}
                  />
                </div>
                <div className="section-label">
                  <Settings2 />
                  {t('音乐参数', 'Musical parameters')}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {number(t('速度 (BPM)', 'Tempo (BPM)'), 'bpm', 30, 300)}
                  <Select
                    label={t('调性', 'Key')}
                    value={p.key}
                    options={keys.flatMap((k) => [k, k + 'm']).map((k) => [k, keyName(k, t)] as const)}
                    change={(key) => put({ key })}
                  />
                  <Select
                    label={t('拍号', 'Meter')}
                    value={p.time}
                    options={['2/4', '3/4', '4/4', '6/8']}
                    change={(time) => put({ time })}
                  />
                  {number(
                    mode === 'complete'
                      ? t('续写时长 (秒)', 'Extend (s)')
                      : t('时长 (秒)', 'Duration (s)'),
                    'duration',
                    10,
                    600,
                  )}
                  {number(t('推理步数', 'Steps'), 'steps', 1, p.model === models[0] ? 20 : 200)}
                  {number(t('生成数量', 'Batch size'), 'batch', 1, 8)}
                </div>
                <details>
                  <summary>
                    <span>{t('高级设置', 'Advanced settings')}</span>
                    <ChevronDown size={15} />
                  </summary>
                  <div className="grid grid-cols-2 gap-3 pb-3">
                    {number(t('种子 (-1 随机)', 'Seed (-1 random)'), 'seed', -1, 2147483647)}
                    <Select
                      label={t('演唱语言', 'Vocal language')}
                      value={p.language}
                      options={[
                        ['zh', t('中文', 'Chinese')],
                        ['en', t('英语', 'English')],
                        ['ja', t('日语', 'Japanese')],
                        ['ko', t('韩语', 'Korean')],
                        ['fr', t('法语', 'French')],
                      ]}
                      change={(language) => put({ language })}
                    />
                    <Select
                      label={t('生成格式', 'Generation format')}
                      value={p.format}
                      options={['wav', 'mp3', 'flac', 'opus', 'aac']}
                      change={(format) => put({ format })}
                    />
                  </div>
                  {model}
                  <small>
                    {t(
                      '离线预览可另行导出 WAV、FLAC 或 MP3。',
                      'Offline previews export separately to WAV, FLAC or MP3.',
                    )}
                  </small>
                </details>
              </>
            )}
          </>
        )}
      </div>
      <div className="submit">
        <button onClick={run} className="primary wide">
          {tab === 2 ? <AudioLines /> : <Sparkles />}
          {live && 'Live · '}
          {tab === 3
              ? t('返回创作', 'Back to composer')
              : tab === 0
                ? t('生成音乐', 'Generate Track')
                : t(...modes[mode])}
        </button>
      </div>
    </aside>
  )
}
