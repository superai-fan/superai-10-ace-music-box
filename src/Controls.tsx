import { useLayoutEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { clamp, type T } from './domain'
export function Icon({
  title,
  children,
  onClick,
  active,
}: {
  title: string
  children: ReactNode
  onClick: () => void
  active?: boolean
}) {
  return (
    <button
      type="button"
      className={`icon ${active ? 'on' : ''}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
export function Select({
  label,
  value,
  options,
  change,
}: {
  label: string
  value: string | number
  options: readonly (string | number | readonly [string, string])[]
  change: (v: string) => void
}) {
  return (
    <label className="field">
      {label}
      <span className="relative">
        <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
          {options.map((item) =>
            typeof item === 'object' ? (
              <option key={item[0]} value={item[0]}>
                {item[1]}
              </option>
            ) : (
              <option key={item}>{item}</option>
            ),
          )}
        </select>
        <ChevronDown size={13} />
      </span>
    </label>
  )
}
export function Numeric({
  label,
  value,
  min,
  max,
  change,
}: {
  label: string
  value: number
  min: number
  max: number
  change: (v: number) => void
}) {
  const [draft, set] = useState<string>()
  return (
    <label className="field">
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={draft ?? value}
        onChange={(e) => {
          set(e.target.value)
          change(clamp(Math.round(+e.target.value), min, max))
        }}
        onBlur={() => set(undefined)}
      />
    </label>
  )
}
export function Toggle({ label, value, change }: { label: string; value: boolean; change: () => void }) {
  return (
    <button
      type="button"
      className="switch"
      role="switch"
      aria-label={label}
      aria-checked={value}
      onClick={change}
    >
      <i />
    </button>
  )
}
export function Range({
  label,
  value,
  change,
  min = 0,
  max = 1,
  step = 0.01,
  color = '#a3e635',
}: {
  label: string
  value: number
  change: (v: number) => void
  min?: number
  max?: number
  step?: number
  color?: string
}) {
  return (
    <input
      type="range"
      aria-label={label}
      title={`${label}: ${value}`}
      style={{ '--fill': `${(100 * (value - min)) / (max - min)}%`, '--tint': color } as CSSProperties}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => change(+e.target.value)}
    />
  )
}
export function Dialog({
  title,
  close,
  t,
  children,
}: {
  title: string
  close: () => void
  t: T
  children: ReactNode
}) {
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const previous = document.activeElement
    const bodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panel.current?.querySelector('button')?.focus()
    return () => {
      document.body.style.overflow = bodyOverflow
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    }
  }, [])
  useLayoutEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
      if (event.key !== 'Tab' || !panel.current) return
      const items = panel.current.querySelectorAll<HTMLElement>(
        'button:enabled:not([tabindex="-1"]), input:enabled, select:enabled, textarea:enabled, a[href]',
      )
      const first = items[0], last = items[items.length - 1]
      if (!panel.current.contains(document.activeElement) ||
          document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault()
        const target = event.shiftKey ? last : first
        target.focus()
      }
    }
    document.addEventListener('keydown', keyboard)
    return () => document.removeEventListener('keydown', keyboard)
  }, [close])
  return (
    <div
      className="backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section ref={panel} role="dialog" aria-modal="true" aria-label={title} className="panel dialog">
        <div className="heading">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon"
            aria-label={t('关闭', 'Close')}
            onClick={close}
          >
            <X />
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}
