// Theme controls. ThemeSync keeps "System" in step with the device setting;
// ThemeSwitcher is the Settings control.  Tags: UX-A11Y
'use client'
import { useEffect, useState } from 'react'
import { applyTheme, readTheme, saveTheme, type ThemeChoice } from '@/lib/client/theme'
import { IconMonitor, IconMoon, IconSun } from '@/components/ui/icons'

export function ThemeSync() {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => applyTheme(readTheme())
    sync()
    mq.addEventListener('change', sync)
    window.addEventListener('storage', sync) // changed in another tab
    return () => { mq.removeEventListener('change', sync); window.removeEventListener('storage', sync) }
  }, [])
  return null
}

const OPTIONS: { value: ThemeChoice; label: string; Icon: typeof IconSun }[] = [
  { value: 'system', label: 'System', Icon: IconMonitor },
  { value: 'light', label: 'Light', Icon: IconSun },
  { value: 'dark', label: 'Dark', Icon: IconMoon },
]

export function ThemeSwitcher() {
  const [choice, setChoice] = useState<ThemeChoice | null>(null)
  useEffect(() => setChoice(readTheme()), [])
  return (
    <div role="radiogroup" aria-label="Appearance" className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-canvas p-1">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={choice === o.value}
          onClick={() => { setChoice(o.value); saveTheme(o.value) }}
          className={`flex min-h-10 items-center justify-center gap-2 rounded-md text-sm font-medium ${choice === o.value ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-ink-soft hover:text-ink'}`}
        >
          <o.Icon className="size-4" />{o.label}
        </button>
      ))}
    </div>
  )
}
