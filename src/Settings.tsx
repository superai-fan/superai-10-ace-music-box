import { useState } from 'react'
import { defaultBridge, health } from './api/live'
import { Activity, LockKeyhole } from 'lucide-react'
import { Dialog, Select } from './Controls'
import type { T } from './domain'
export const emptySettings = {
  aceStepBaseUrl: '',
  aceStepApiKey: '',
  bridgeBaseUrl: '',
  demucsDevice: '',
  demucsDefaultModel: '',
  llmBaseUrl: '',
  llmApiKey: '',
  llmModel: '',
  baiduTtsApiKey: '',
  baiduTtsSecretKey: '',
  bytedanceVideoApiKey: '',
  ocrApiKey: '',
}
export type Config = typeof emptySettings
export async function check(cfg: Config) {
  await health(cfg.bridgeBaseUrl)
  if (!cfg.aceStepBaseUrl.trim()) return
  const base = new URL(cfg.aceStepBaseUrl)
  if (!['http:', 'https:'].includes(base.protocol)) throw Error()
  await Promise.all(
    ['/health', '/v1/stats'].map(async (path) => {
      const res = await fetch(cfg.aceStepBaseUrl.replace(/\/+$/, '') + path, {
        headers: cfg.aceStepApiKey ? { Authorization: `Bearer ${cfg.aceStepApiKey}` } : {},
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      })
      if (!res.ok) throw Error()
      const data = await res.json()
      if (data.error || (data.code && data.code !== 200)) throw Error()
    }),
  )
}
export default function Settings({
  t,
  config,
  save,
  close,
  live,
}: {
  t: T
  config: Config
  save: (v: Config, online: boolean) => void
  close: () => void
  live: boolean
}) {
  const [draft, set] = useState(config),
    [state, status] = useState(0)
  function put(key: keyof Config, value: string) {
    set({ ...draft, [key]: value })
    status(0)
  }
  function field(key: keyof Config, label: string, placeholder = '') {
    const secret = key.endsWith('Key')
    return (
      <label className="field">
        {label}
        <input
          type={secret ? 'password' : 'text'}
          autoComplete="off"
          name={key}
          value={draft[key]}
          placeholder={placeholder}
          onChange={(e) => put(key, e.target.value)}
        />
      </label>
    )
  }
  return (
    <Dialog title={t('设置', 'Settings')} t={t} close={close}>
      <form
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault()
          save(draft, state === 2)
        }}
      >
        <small className="flex items-center gap-2">
          <LockKeyhole size={14} />
          {t('仅在本次会话中保存，不写入本地存储。', 'Kept only in memory for this session.')}
        </small>
        {live && (
          <div className="cyan-note">
            {t(
              '留空使用默认本地桥接。上游由桥接服务配置，未配置时使用模拟器。',
              'Leave the bridge URL blank for the local default. The bridge controls the upstream and simulates jobs if none is configured.',
            )}
          </div>
        )}
        <h3>{t('音乐引擎与桥接', 'Music engine & bridge')}</h3>
        <div className="fields">
          {field(
            'aceStepBaseUrl',
            t('ACE-Step 1.5 服务地址', 'ACE-Step API URL'),
            'http://localhost:8001',
          )}
          {field('aceStepApiKey', t('ACE-Step 密钥（可选）', 'ACE-Step Token (optional)'))}
          {field(
            'bridgeBaseUrl',
            t('SuperAI 本地音乐桥接', 'Local Bridge URL'),
            defaultBridge,
          )}
          <button
            type="button"
            className="secondary"
            disabled={state === 1}
            onClick={async () => {
              status(1)
              try {
                await check(draft)
                status(2)
              } catch {
                status(3)
              }
            }}
          >
            <Activity />
            {
              [
                t('检测桥接连接', 'Check bridge'),
                t('正在检测', 'Checking…'),
                t('连接成功', 'Connected'),
                t('未连接，重试', 'Offline · retry'),
              ][state]
            }
          </button>
        </div>
        <h3>Demucs</h3>
        <div className="fields">
          <Select
            label={t('计算设备', 'Compute device')}
            value={draft.demucsDevice}
            options={[['', t('自动选择', 'Automatic')], 'auto', 'cuda', 'cpu', 'mps']}
            change={(v) => put('demucsDevice', v)}
          />
          {field('demucsDefaultModel', t('默认分轨模型', 'Default stem model'), 'htdemucs_ft')}
        </div>
        <h3>{t('歌词助手', 'Lyrics copilot')}</h3>
        <div className="fields">
          {field(
            'llmBaseUrl',
            t('OpenAI 兼容歌词助手地址', 'OpenAI-Compatible Base URL'),
            'https://api.example.com/v1',
          )}
          {field('llmApiKey', t('歌词助手密钥', 'LLM API Key'))}
          {field('llmModel', t('歌词模型 ID', 'Lyrics Model ID'), 'gpt-4o-mini')}
        </div>
        <h3>{t('扩展服务', 'Extensions')}</h3>
        <div className="fields">
          {field('baiduTtsApiKey', t('百度语音 API 密钥', 'Baidu TTS API Key'))}
          {field('baiduTtsSecretKey', t('百度语音私密密钥', 'Baidu TTS Secret'))}
          {field('bytedanceVideoApiKey', t('字节视频生成密钥', 'ByteDance Video API Key'))}
          {field('ocrApiKey', t('曲谱与歌词 OCR 密钥', 'OCR API Key'))}
        </div>
        <div className="flex justify-end gap-3">
          <button type="button" className="secondary" onClick={close}>
            {t('取消', 'Cancel')}
          </button>
          <button className="primary" type="submit">
            {t('保存设置', 'Save settings')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
