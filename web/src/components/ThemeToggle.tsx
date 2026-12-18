import type { KeyboardEvent } from 'react'
import { track } from '../lib/analytics'
import { setTheme, useTheme, type ThemeChoice } from '../lib/theme'
import { Icon, type IconName } from './Icon'

const CHOICES: { id: ThemeChoice; label: string; icon: IconName }[] = [
  { id: 'system', label: 'System', icon: 'monitor' },
  { id: 'light', label: 'Light', icon: 'sun' },
  { id: 'dark', label: 'Dark', icon: 'moon' },
]

/** System, Light or Dark: a three-way segmented control, arrow keys move between them. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const theme = useTheme()

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = CHOICES[(i + step + CHOICES.length) % CHOICES.length]
    setTheme(next.id)
    ;(e.currentTarget.parentElement?.children[CHOICES.indexOf(next)] as HTMLElement | undefined)?.focus()
  }

  return (
    <div className={`theme-toggle ${className}`} role="radiogroup" aria-label="Theme">
      {CHOICES.map((c, i) => (
        <button
          key={c.id}
          type="button"
          role="radio"
          aria-checked={theme === c.id}
          aria-label={c.label}
          title={c.label}
          tabIndex={theme === c.id ? 0 : -1}
          onClick={() => {
            setTheme(c.id)
            track('theme_changed', { theme: c.id })
          }}
          onKeyDown={(e) => onKey(e, i)}
        >
          <Icon name={c.icon} size={14} />
        </button>
      ))}
    </div>
  )
}
