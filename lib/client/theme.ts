// Appearance: System (follow the phone/computer), Light or Dark. Stored per
// device; applied as <html data-theme> before first paint (see app/layout.tsx).
// Tags: UX-A11Y
'use client'

export type ThemeChoice = 'system' | 'light' | 'dark'
export const THEME_KEY = 'ot:theme'
const BAR = { light: '#ffffff', dark: '#111a28' } // browser/status bar colour

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

export function applyTheme(choice: ThemeChoice) {
  const dark = choice === 'dark' || (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  const mode = dark ? 'dark' : 'light'
  document.documentElement.dataset.theme = mode
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', BAR[mode]))
}

export function saveTheme(choice: ThemeChoice) {
  try { localStorage.setItem(THEME_KEY, choice) } catch {}
  applyTheme(choice)
}
