import { useEffect, useRef, useState } from 'react'
import { Download, Trash2, Upload } from 'lucide-react'
import { Dialog, Icon } from './Controls'
import { tabs, type Params, type T } from './domain'
import { applyPreset, readPreset, readSaved, songwriter, type Preset, type SavedPreset } from './presets'
import * as bridge from './api/live'

type Modal = { t: T; close: () => void }
const storageKey = 'sonicbox.presets.v1'

function download({ name, params }: SavedPreset) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ name, params }, null, 2)], { type: 'application/json' }))
  link.download = 'sonicbox-preset.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function PresetLibrary({ t, close, base, p, apply }: Modal & {
  base?: string; p: Params; apply: (params: Params) => void
}) {
  const [items, setItems] = useState<SavedPreset[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let stale = false
    setReady(false)
    setItems([])
    setBusy(true)
    setError('')
    async function load() {
      try {
        const data: unknown = base === undefined
          ? JSON.parse(localStorage.getItem(storageKey) ?? '[]') : await bridge.getPresets(base)
        if (stale) return
        if (!Array.isArray(data)) throw Error()
        const valid: SavedPreset[] = []
        for (const row of data) {
          try { valid.push(readSaved(row)) } catch {
            if (base === undefined) throw Error()
            setError(t('已跳过不兼容的预设', 'Incompatible presets were skipped'))
          }
        }
        setItems(valid)
        setReady(true)
      } catch {
        if (!stale) setError(t('无法读取预设库', 'Could not read the preset library'))
      } finally { if (!stale) setBusy(false) }
    }
    void load()
    return () => { stale = true }
  }, [base])
  async function update(action: 'save' | 'import' | 'delete', file?: File, id?: string) {
    setBusy(true)
    setError('')
    try {
      let next: SavedPreset[]
      if (action === 'delete' && id) {
        if (base !== undefined) await bridge.deletePreset(base, id)
        next = items.filter(item => item.id !== id)
      } else {
        let preset: Preset
        if (file) {
          if (file.size > 128 * 1024) {
            setError(t('预设文件不能超过 128 KiB。', 'Preset files must be 128 KiB or smaller.'))
            return
          }
          const content = await file.text()
          try {
            preset = readPreset(JSON.parse(content))
          } catch (error) {
            setError(error instanceof SyntaxError
              ? t('JSON 格式错误，请检查文件后重试。', 'Invalid JSON. Check the file and try again.')
              : t('预设无效，请检查名称和生成参数。', 'Invalid preset. Check the name and generation parameters.'))
            return
          }
        } else {
          preset = readPreset({ name, params: songwriter(p, t) })
        }
        const saved = base === undefined ? { ...preset, id: crypto.randomUUID() } : await bridge.createPreset(base, preset)
        next = [...items, saved]
      }
      if (base === undefined) localStorage.setItem(storageKey, JSON.stringify(next))
      setItems(next)
      if (action === 'save') setName('')
    } catch {
      setError(t('操作失败，请检查预设 JSON、参数或存储。', 'Could not update library. Check preset JSON, parameters or storage.'))
    } finally { setBusy(false) }
  }
  return (
    <Dialog title={t('预设库', 'Presets')} {...{ t, close }}>
      <div className="dialog-body">
        <small>{base === undefined ? t('演示 · 保存在此浏览器', 'Demo · saved in this browser') : t('实时 · 保存在桥接服务', 'Live · saved on the bridge')}
          {' · '}{t('包含音乐描述、歌词与生成参数', 'Includes prompt, lyrics and generation controls')}</small>
        <form className="flex items-end gap-2" onSubmit={e => { e.preventDefault(); void update('save') }}>
          <label className="field flex-1">{t('预设名称', 'Preset name')}
            <input maxLength={100} value={name} onChange={e => setName(e.target.value)} />
          </label>
          <button className="primary" disabled={busy || !ready || !name.trim()}>{t('保存当前', 'Save preset')}</button>
        </form>
        <label className="import preset-import"><Upload />{t('导入 JSON', 'Import JSON')}
          <input type="file" accept=".json,application/json" disabled={busy || !ready} onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void update('import', file)
          }} />
        </label>
        {error && <div className="preset-error" role="alert">{error}</div>}
        {!items.length && ready && <small>{t('暂无预设', 'No presets yet')}</small>}
        {items.slice().reverse().map(item => (
          <div className="preset-row" key={item.id}>
            <button className="truncate" onClick={() => { apply(applyPreset(item.params)); close() }}>
              <strong className="block truncate">{item.name}</strong>
              <small>{item.params.bpm} BPM · {item.params.key_scale} · {item.params.audio_duration}s</small>
            </button>
            <Icon title={t('导出 JSON', 'Export JSON') + ' · ' + item.name} onClick={() => download(item)}><Download /></Icon>
            <button className="icon" aria-label={t('删除', 'Delete') + ' · ' + item.name} disabled={busy}
              onClick={() => void update('delete', undefined, item.id)}><Trash2 /></button>
          </div>
        ))}
      </div>
    </Dialog>
  )
}

export function BatchDialog({ t, close, p, submit, live }: Modal & {
  p: Params; submit: (prompts: string[]) => void; live: boolean
}) {
  const [draft, edit] = useState('')
  const prompts = draft.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const invalid = prompts.length > 8 || prompts.some(line => line.length > 500)
  return (
    <Dialog title={t('批量生成', 'Batch generate')} {...{ t, close }}>
      <div className="dialog-body">
        <small>{t('每行一个音乐描述，最多 8 行，每行 500 字。共用当前歌词和生成参数。', 'One prompt per line, up to 8 lines of 500 characters. Uses current lyrics and generation controls.')}</small>
        <label className="field">{t('批量描述', 'Batch prompts')}
          <textarea className="batch-input" rows={6} value={draft} onChange={e => edit(e.target.value)} />
        </label>
        {invalid && <small role="alert">{t('请减少行数或缩短描述', 'Use fewer or shorter prompts')}</small>}
        <div className="line flex-wrap gap-3">
          <small>{live ? 'Live' : 'Demo'} · {prompts.length} {t('个任务', 'jobs')} × {p.batch} {t('首', 'takes')}</small>
          <button className="primary" disabled={invalid || !prompts.length} onClick={() => submit(prompts)}>
            {t('提交批量任务', 'Submit batch')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

export function useShortcuts(open: (name: string) => void, view: (i: number) => void) {
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || document.querySelector('[role=dialog]')) return
      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() !== 'k' || e.shiftKey) return
      } else {
        if (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable]')) return
        if (/^[1-4]$/.test(e.key)) { view(Number(e.key) - 1); return }
        if (e.key !== '?') return
      }
      e.preventDefault()
      open('commands')
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, view])
}

export function CommandPalette({ t, close, open, view, clear }: Modal & {
  open: (name: string) => void; view: (i: number) => void; clear: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const selected = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  const [index, choose] = useState(0)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { selected.current?.scrollIntoView?.({ block: 'nearest' }) }, [index, query])
  const commands = [
    { label: t('预设库', 'Presets'), run: () => open('presets') },
    { label: t('批量生成', 'Batch generate'), run: () => open('batch') },
    ...tabs.map((pair, i) => ({ label: t(...pair), key: String(i + 1), run: () => { view(i); close() } })),
    { label: t('清除已完成', 'Clear completed'), run: () => { clear(); close() } },
    { label: t('设置', 'Settings'), run: () => open('settings') },
    { label: t('关于与许可', 'About & Licenses'), run: () => open('about') },
  ].filter(c => c.label.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <Dialog title={t('快捷键与命令面板', 'Quick Shortcuts & Command Palette')} {...{ t, close }}>
      <div className="dialog-body">
        <label className="field">{t('搜索命令', 'Find a command')}
          <input ref={input} role="combobox" aria-expanded="true" aria-controls="command-options"
            aria-activedescendant={commands.length ? `command-${index}` : undefined} value={query} onChange={e => { setQuery(e.target.value); choose(0) }} onKeyDown={e => {
            if (!commands.length || e.nativeEvent.isComposing) return
            if (e.key === 'Enter') { e.preventDefault(); commands[index].run() }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              choose((index + (e.key === 'ArrowDown' ? 1 : -1) + commands.length) % commands.length)
            }
          }} />
        </label>
        <div id="command-options" role="listbox" aria-label={t('命令', 'Commands')}>
          {commands.map((cmd, i) => (
            <button className={'command' + (i === index ? ' current' : '')} key={cmd.label}
              id={`command-${i}`} role="option" aria-selected={i === index} tabIndex={-1}
              ref={i === index ? selected : null} onMouseDown={e => e.preventDefault()} onClick={cmd.run}>
              {cmd.label}{'key' in cmd && <kbd>{cmd.key}</kbd>}
            </button>
          ))}
        </div>
        {!commands.length && <small role="status">{t('没有匹配的命令', 'No matching commands')}</small>}
        <small>Ctrl / ⌘ + K · ? {t('打开', 'Open')}　↑ ↓ {t('选择', 'Select')}　Enter {t('执行', 'Run')}　Esc {t('关闭', 'Close')}　Space {t('播放 / 暂停', 'Play / pause')}</small>
      </div>
    </Dialog>
  )
}
