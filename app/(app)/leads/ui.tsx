// Small shared pieces for the Leads pages (server-safe).  Tags: LEADS UX-A11Y
import { syncHealth, type SyncState } from '@/lib/leads/metrics'

const TONE: Record<string, string> = {
  neutral: 'tone-neutral',
  info: 'tone-info',
  warn: 'tone-warn',
  danger: 'tone-danger',
  success: 'tone-success',
}

/** Dot + text (never colour alone). */
export function Pill({ tone, children }: { tone: string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium ${TONE[tone] ?? TONE.neutral}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  )
}

/**
 * Untrusted text (email bodies, replies, website-derived notes) shown exactly
 * as text: React escapes it, nothing is parsed as HTML or markdown, and links
 * stay plain text (no auto-linking).  Tags: SEC-XSS
 */
export function PlainText({ text, className = '' }: { text: string; className?: string }) {
  return <div className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${className}`}>{text}</div>
}

/** Last sync + whether Yung's loop is running / sending is paused. */
export function SyncBanner({ state, now }: { state: SyncState | null; now: number }) {
  const h = syncHealth(state?.last_push_at ?? null, now)
  const cls = h.tone === 'success' ? 'border-line bg-surface' : h.tone === 'warn' ? 'tone-warn' : 'tone-danger'
  return (
    <div role="status" className={`mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border px-3 py-2 text-sm ${cls}`}>
      <span className="font-medium">{h.label}</span>
      {state && (
        <>
          <Pill tone={state.yung_running ? 'success' : 'neutral'}>{state.yung_running ? 'Yung running' : 'Yung stopped'}</Pill>
          {state.sending_paused && <Pill tone="warn">Sending paused</Pill>}
        </>
      )}
      {h.tone !== 'success' && (
        <span className="text-ink-soft">
          {state ? 'Showing the last snapshot. The laptop is probably asleep or off; it catches up by itself when it’s back (or press Sync now).' : 'Set it up in Settings → Yung.'}
        </span>
      )}
      {state?.last_error && <span className="basis-full text-ink-soft">{state.last_error}</span>}
    </div>
  )
}
