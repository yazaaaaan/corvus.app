// Install button for phones and computers. Once installed it stays put and
// reads "App installed" instead of disappearing. Chrome only fires its one-tap install prompt when
// it thinks the app isn't installed (and not right after a dismissal), so the
// button always works: native prompt when available, otherwise the two-tap
// menu steps. iPhone/iPad need Share → Add to Home Screen (also required there
// for pop-up notifications).  Tags: UX-RESPONSIVE (PWA)
'use client'
import { useEffect, useRef, useState } from 'react'
import { IconAlert, IconCheck, IconDownload } from '@/components/ui/icons'

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
type RelatedApps = { getInstalledRelatedApps?: () => Promise<unknown[]> }

export function isIOS() {
  if (typeof navigator === 'undefined') return false
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

export function isInstalled() {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
}

/** Android Chrome with "Desktop site" ticked reports a desktop Linux UA on a touch phone. */
function isDesktopSiteOnPhone() {
  const ua = navigator.userAgent
  return !/Android|iPhone|iPad/.test(ua) && /Linux|X11/.test(ua) && navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 600
}

// Remembered per browser: a computer's browser tab can't otherwise tell that
// the app is installed. Cleared whenever Chrome offers to install again.
const INSTALLED_KEY = 'ops-app-installed'
function remember(installed: boolean) {
  try { if (installed) localStorage.setItem(INSTALLED_KEY, '1'); else localStorage.removeItem(INSTALLED_KEY) } catch {}
}
function remembered() {
  try { return localStorage.getItem(INSTALLED_KEY) === '1' } catch { return false }
}

// Captured once per page load so the button works on whichever page it's shown.
let deferred: InstallPrompt | null = null
const listeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as InstallPrompt
    remember(false) // Chrome only offers this when the app isn't installed
    listeners.forEach((l) => l())
  })
}

const isPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

function Installed({ compact, children }: { compact: boolean; children?: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <span role="status" className={`btn-secondary pointer-events-none ${compact ? 'w-full' : ''}`}>
        <IconCheck className="size-4 text-success" />App installed
      </span>
      {!compact && children && <p className="muted text-sm">{children}</p>}
    </div>
  )
}

const BANNER_KEY = 'ops-install-banner-dismissed'
const BANNER_SNOOZE_MS = 14 * 86_400_000

/**
 * A slim top banner offering one-tap install, shown only when the browser
 * itself says the app isn't installed at this address (its install prompt
 * fired) — e.g. right after OPS moved to a new address and the old app icon
 * now opens it with an address bar. Hidden inside the installed app and for
 * two weeks after "Not now".
 */
export function InstallBanner() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (isInstalled()) return
    let snoozed = false
    try { snoozed = Date.now() - Number(localStorage.getItem(BANNER_KEY) ?? 0) < BANNER_SNOOZE_MS } catch {}
    if (snoozed) return
    const sync = () => setShow(deferred !== null)
    sync()
    listeners.add(sync)
    const onInstalled = () => { remember(true); setShow(false) }
    window.addEventListener('appinstalled', onInstalled)
    return () => { listeners.delete(sync); window.removeEventListener('appinstalled', onInstalled) }
  }, [])
  if (!show) return null

  async function install() {
    const p = deferred
    if (!p) return setShow(false)
    deferred = null
    await p.prompt()
    if ((await p.userChoice).outcome === 'accepted') remember(true)
    setShow(false)
  }
  function later() {
    try { localStorage.setItem(BANNER_KEY, String(Date.now())) } catch {}
    setShow(false)
  }
  return (
    <div role="region" aria-label="Install the app" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-brand/30 bg-brand/10 px-3 py-2 text-sm">
      <IconDownload className="size-4 shrink-0 text-brand" />
      <span className="min-w-0 flex-1">Install <b>Corvus</b> as an app for a cleaner window and pop-up notifications. If you had the old app, remove it after.</span>
      <button type="button" className="btn-primary btn-sm" onClick={install}>Install</button>
      <button type="button" className="btn-ghost btn-sm" onClick={later}>Not now</button>
    </div>
  )
}

export function InstallApp({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<'unknown' | 'standalone' | 'installed' | 'ios' | 'android' | 'desktop-site' | 'other'>('unknown')
  const [canPrompt, setCanPrompt] = useState(false)
  const [phone, setPhone] = useState(true)
  const steps = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    setPhone(isPhone())
    if (isInstalled()) { remember(true); return setState('standalone') }
    if (isIOS()) return setState(remembered() ? 'installed' : 'ios')
    if (isDesktopSiteOnPhone()) return setState('desktop-site')
    setState(!deferred && remembered() ? 'installed' : /Android/.test(navigator.userAgent) ? 'android' : 'other')
    const sync = () => {
      setCanPrompt(deferred !== null)
      if (deferred) setState((s) => (s === 'installed' ? (/Android/.test(navigator.userAgent) ? 'android' : 'other') : s))
    }
    sync()
    listeners.add(sync)
    const onInstalled = () => { remember(true); setState('installed') }
    window.addEventListener('appinstalled', onInstalled)
    // Chrome on Android can tell us the app is already on this phone.
    const nav = navigator as Navigator & RelatedApps
    nav.getInstalledRelatedApps?.().then((apps) => { if (apps.length > 0) { remember(true); setState('installed') } }).catch(() => {})
    return () => { listeners.delete(sync); window.removeEventListener('appinstalled', onInstalled) }
  }, [])

  async function install() {
    if (deferred) {
      const p = deferred
      deferred = null
      setCanPrompt(false)
      await p.prompt()
      if ((await p.userChoice).outcome === 'accepted') { remember(true); return setState('installed') }
    }
    steps.current?.showModal()
  }

  if (state === 'unknown') return null
  if (state === 'standalone') return <Installed compact={compact}>You’re using it now.</Installed>
  if (state === 'installed') {
    return phone ? (
      <Installed compact={compact}>
        Open <strong>Ops Tracker</strong> from your home screen.
      </Installed>
    ) : (
      <Installed compact={compact}>
        Open <strong>Ops Tracker</strong> from your Start menu, dock or desktop. In Chrome you can also click <strong>Open in app</strong> at the right end of the address bar.
      </Installed>
    )
  }
  if (state === 'ios') {
    if (compact) return <p className="text-sm">To install: Safari → Share <span aria-hidden="true">(□↑)</span> → <strong>Add to Home Screen</strong>.</p>
    return (
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>Open this page in <strong>Safari</strong>.</li>
        <li>Tap the <strong>Share</strong> button <span aria-hidden="true">(□↑)</span>.</li>
        <li>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
        <li>Open Ops Tracker from your Home Screen and turn on pop-ups below.</li>
      </ol>
    )
  }
  return (
    <>
      {state === 'desktop-site' && (
        <p className="mb-1.5 flex items-center gap-1 text-xs text-ink-soft">
          <IconAlert className="size-3.5 shrink-0 text-warn" />Desktop site is on, so the app may install with small text.
        </p>
      )}
      <button className={compact ? 'btn-secondary w-full' : 'btn-primary'} onClick={install}>
        <IconDownload className="size-4" />Install app
      </button>
      <dialog ref={steps} aria-labelledby="install-steps-h" className="sheet" onClick={(e) => { if (e.target === e.currentTarget) steps.current?.close() }}>
        <div className="space-y-3 p-5">
          <h2 id="install-steps-h" className="h2">Install in two taps</h2>
          {state === 'android' || state === 'desktop-site' ? (
            <ol className="list-decimal space-y-2 pl-5">
              <li>Tap <strong>⋮</strong> at the top right of Chrome.</li>
              <li>Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong> → <strong>Install</strong>).</li>
            </ol>
          ) : (
            <p>Use your browser menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>. In Chrome on a computer you can also click the install icon at the right end of the address bar.</p>
          )}
          <p className="muted">If the menu shows <strong>Open in app</strong> instead, it’s already installed — remove the old icon first if its text looks tiny.</p>
          <div className="sheet-actions"><button className="btn-primary" onClick={() => steps.current?.close()}>Got it</button></div>
        </div>
      </dialog>
    </>
  )
}
