import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from './App'
import { defaultBridge } from './api/live'
import { applyPreset, readPreset, songwriter } from './presets'
import { defaults } from './domain'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const edit = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
const escape = () => fireEvent.keyDown(document, { key: 'Escape' })

it('localizes and filters commands, respects typing and does not stack dialogs', () => {
  render(<App />)
  fireEvent.keyDown(screen.getByLabelText('音乐描述'), { key: '?' })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.keyDown(window, { key: '?' })
  expect(screen.getByRole('dialog', { name: '快捷键与命令面板' })).toBeTruthy()
  escape()
  click('中文 / EN')
  fireEvent.keyDown(window, { ctrlKey: true, key: 'k' })
  const search = screen.getByLabelText('Find a command')
  expect(document.activeElement).toBe(search)
  edit('Find a command', 'sett')
  fireEvent.keyDown(search, { key: 'Enter' })
  fireEvent.keyDown(window, { ctrlKey: true, key: 'k' })
  expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Settings')
})

it('closes the palette with Escape from search and restores editor focus', () => {
  render(<App />)
  const editor = screen.getByLabelText('音乐描述')
  editor.focus()
  fireEvent.keyDown(editor, { key: 'k', ctrlKey: true })
  const search = screen.getByLabelText('搜索命令')
  expect(document.activeElement).toBe(search)
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(editor)
})

it('wraps arrow navigation, ignores empty results and runs the selected command', () => {
  render(<App />)
  fireEvent.keyDown(window, { key: '?' })
  const search = screen.getByRole('combobox', { name: '搜索命令' })
  const key = (key: string) => fireEvent.keyDown(search, { key })
  const selected = () => within(screen.getByRole('listbox')).getByRole('option', { selected: true })
  key('ArrowUp')
  expect(selected().textContent).toBe('关于与许可')
  key('ArrowDown')
  expect(selected().textContent).toBe('预设库')
  edit('搜索命令', 'no-match')
  key('ArrowDown')
  key('Enter')
  expect(screen.getByText('没有匹配的命令')).toBeTruthy()
  edit('搜索命令', '')
  key('ArrowDown')
  expect(search.getAttribute('aria-activedescendant')).toBe(selected().id)
  expect(selected().textContent).toBe('批量生成')
  key('Enter')
  expect(screen.getByRole('dialog', { name: '批量生成' })).toBeTruthy()
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
})

it('disables empty, whitespace-only and over-limit batches without changing the queue', () => {
  render(<App />)
  click('中文 / EN')
  click('Batch generate')
  const submit = screen.getByRole('button', { name: 'Submit batch' }) as HTMLButtonElement
  for (const value of ['', ' \n\t\r\n ', 'a\n'.repeat(9), 'x'.repeat(501)]) {
    edit('Batch prompts', value)
    expect(submit.disabled).toBe(true)
    fireEvent.click(submit)
  }
  expect(screen.getAllByRole('progressbar')).toHaveLength(2)
  edit('Batch prompts', 'x\n'.repeat(8))
  expect(submit.disabled).toBe(false)
})

it('round-trips only songwriter fields and rejects invalid preset parameters', () => {
  const input = { ...defaults, prompt: 'night', lyrics: 'sky', time: '6/8', seed: 14, batch: 3 }
  const params = songwriter(input, () => '')
  const clean = readPreset({ name: 'Night', params })
  expect(clean.params).toEqual(params)
  expect(applyPreset(clean.params)).toEqual(input)
  for (const input of [null, [], { name: '   ', params }, { name: 'Night', params, extra: true },
    { name: 'Night', params: { ...params, src_audio_path: 'drop' } }]) expect(() => readPreset(input)).toThrow()
  for (const fields of [{}, { bpm: 500 }, { prompt: 1 }, { inference_steps: 21 }, { batch_size: 0 },
    { bpm: null }, { audio_duration: null }, { model: null }, { prompt: 'ok', extra: true },
    { seed: 1.2 }, { thinking: 'false' }, { vocal_language: 'unknown' }, { audio_format: 'bad' }]) {
    expect(() => readPreset({ name: 'Bad', params: fields })).toThrow()
  }
})

it('saves, reopens, imports, applies and deletes Demo presets without a bridge', async () => {
  render(<App />)
  click('中文 / EN')
  click('Presets')
  edit('Preset name', 'Morning')
  click('Save preset')
  expect(await screen.findByText('Morning')).toBeTruthy()
  escape()
  click('Presets')
  expect(await screen.findByLabelText('Export JSON · Morning')).toBeTruthy()
  const file = { size: 60, text: async () => JSON.stringify({ name: 'Evening', params: { prompt: 'slow', bpm: 75 } }) }
  fireEvent.change(screen.getByLabelText('Import JSON'), { target: { files: [file] } })
  fireEvent.click(await screen.findByText('Evening'))
  expect((screen.getByLabelText('Tempo (BPM)') as HTMLInputElement).value).toBe('75')
  click('Presets')
  click('Delete · Morning')
  expect(screen.queryByText('Morning')).toBeNull()
  expect(screen.getByText('Evening')).toBeTruthy()
})

it('preserves the Demo library after a truncated import and clears the Chinese alert on reopen', async () => {
  render(<App />)
  click('预设库')
  edit('预设名称', '晨光')
  click('保存当前')
  await screen.findByText('晨光')
  const before = localStorage.getItem('sonicbox.presets.v1')
  expect(before).toContain('晨光')
  const file = { size: 8, text: async () => '{"name":' }
  const input = screen.getByLabelText('导入 JSON') as HTMLInputElement
  fireEvent.change(input, { target: { files: [file] } })
  expect((await screen.findByRole('alert')).textContent).toContain('JSON 格式错误')
  expect(input.disabled).toBe(false)
  expect(localStorage.getItem('sonicbox.presets.v1')).toBe(before)
  escape()
  click('预设库')
  expect(await screen.findByText('晨光')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('shows distinct JSON and schema errors without saving, then accepts a corrected Live import', async () => {
  const valid = { name: 'Evening', params: { prompt: 'slow', bpm: 75 } }
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ status: 'ok', upstream: 'mock' }))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ ...valid, id: 'saved', params: { ...valid.params, task_type: 'text2music' } }))
  vi.stubGlobal('fetch', fetcher)
  render(<App />)
  click('中文 / EN')
  click('Live')
  await screen.findByText('Mock bridge')
  click('Presets')
  await screen.findByText('No presets yet')
  const upload = (content: string) => fireEvent.change(screen.getByLabelText('Import JSON'), {
    target: { files: [{ size: content.length, text: async () => content }] },
  })
  upload('{')
  expect((await screen.findByRole('alert')).textContent).toContain('Invalid JSON')
  upload(JSON.stringify({ ...valid, params: { prompt: 'slow', bpm: 301 } }))
  expect((await screen.findByRole('alert')).textContent).toContain('Invalid preset')
  expect(fetcher).toHaveBeenCalledTimes(2)
  upload(JSON.stringify(valid))
  expect(await screen.findByText('Evening')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fetcher.mock.calls[2][0]).toBe(defaultBridge + '/api/presets')
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual(readPreset(valid))
})

it('downloads a re-importable JSON blob without storage metadata and releases the object URL', async () => {
  render(<App />)
  click('中文 / EN')
  click('Presets')
  edit('Preset name', 'Morning')
  click('Save preset')
  const button = await screen.findByLabelText('Export JSON · Morning')
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:local-preview')
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.useFakeTimers()
  fireEvent.click(button)
  expect(download.mock.instances[0]).toMatchObject({ download: 'sonicbox-preset.json', href: 'blob:local-preview' })
  vi.advanceTimersByTime(1000)
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:local-preview')
  vi.useRealTimers()
  const blob = createObjectURL.mock.calls[0][0]
  expect(blob.type).toBe('application/json')
  const content = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
  const data = JSON.parse(content)
  expect(data).toEqual({ name: 'Morning', params: songwriter(defaults, (_, en) => en) })
  expect(readPreset(data)).toEqual(data)
})

it('queues one Demo job per nonblank line and clears only completed jobs', () => {
  vi.useFakeTimers()
  render(<App />)
  click('中文 / EN')
  click('Batch generate')
  edit('Batch prompts', '  first  \n\nsecond')
  click('Submit batch')
  click('Clear completed')
  expect(screen.getByRole('progressbar', { name: 'Preparing' })).toBeTruthy()
  expect(screen.getByRole('progressbar', { name: 'Queued' })).toBeTruthy()
  for (let i = 0; i < 20; i++) act(() => vi.advanceTimersByTime(200))
  expect(screen.getByRole('heading', { name: 'New Track 03' })).toBeTruthy()
  click('Clear completed')
  expect(screen.getAllByRole('progressbar')).toHaveLength(1)
  expect(screen.getByText(/second · ACE/)).toBeTruthy()
  for (let i = 0; i < 20; i++) act(() => vi.advanceTimersByTime(200))
  expect(screen.getByRole('heading', { name: 'New Track 04' })).toBeTruthy()
  click('Clear completed')
  expect(screen.getByText('No jobs yet')).toBeTruthy()
  expect(screen.getByText('New Track 03')).toBeTruthy()
})

it('sends one Live batch, then retries only a failed item with its original parameters', async () => {
  const streams: EventTarget[] = []
  class Events extends EventTarget {
    constructor() { super(); streams.push(this) }
    close() {}
  }
  vi.stubGlobal('EventSource', Events)
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ status: 'ok', upstream: 'mock' }))
    .mockResolvedValueOnce(Response.json({ jobIds: ['one', 'two'], jobs: [{ id: 'one' }, { id: 'two' }] }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ id: 'retry' }))
    .mockImplementation(async () => Response.json({ status: 'cancelled' }))
  vi.stubGlobal('fetch', fetcher)
  render(<App />)
  click('中文 / EN')
  click('Live')
  await screen.findByText('Mock bridge')
  click('Batch generate')
  edit('Batch prompts', 'night\nday')
  click('Submit batch')
  await waitFor(() => expect(streams).toHaveLength(2))
  expect(fetcher.mock.calls[1][0]).toBe(defaultBridge + '/api/batch')
  const { items } = JSON.parse(fetcher.mock.calls[1][1].body)
  expect(items).toMatchObject([{ params: { prompt: 'night' } }, { params: { prompt: 'day' } }])
  await act(async () => {
    streams[0].dispatchEvent(new MessageEvent('failed', { data: JSON.stringify({ id: 'one', status: 'failed', progress: 20, logs: [] }) }))
  })
  edit('Tempo (BPM)', '90')
  click('Clear completed')
  click('Retry')
  await waitFor(() => expect(streams).toHaveLength(3))
  expect(fetcher.mock.calls[2][0]).toBe(defaultBridge + '/api/jobs')
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual(items[0])
  expect(screen.getAllByRole('button', { name: 'Cancel job' })).toHaveLength(2)
})
