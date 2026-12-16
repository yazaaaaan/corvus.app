'use client'
// Settings → AI: this month's AI actions against the allowance, and the
// company's own Gemini key (pasted once, never shown again).
// Tags: SEC-SECRETS UX-CONFIRM
import { useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { ActionDialog } from '@/components/ui/action-dialog'
import { useRefresh } from '@/lib/client/use-refresh'

export type AiStatus = {
  used: number; monthly_limit: number | null; house: boolean; enabled: boolean
  key_hint: string | null; by_feature: Record<string, number>; own_key_actions: number
}

const FEATURE: Record<string, string> = { scout: 'Scout', content: 'Content', audit: 'Audit', image: 'Images' }

export function AiSettings({ status, resetsOn }: { status: AiStatus; resetsOn: string }) {
  const [token, setToken] = useState('')
  const [open, setOpen] = useState(false)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const ownKey = Boolean(status.key_hint)
  const limit = status.monthly_limit
  const pct = limit ? Math.min(100, Math.round((status.used / limit) * 100)) : 0
  const breakdown = Object.entries(status.by_feature).filter(([, n]) => n > 0)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    const res = await api('/api/settings/ai', 'POST', { key: token.trim() })
    setBusy(false)
    if (!res.ok) return toast(res.details?.[0]?.message ?? res.message, 'error')
    setToken('')
    setOpen(false)
    toast('Gemini key saved. Your AI now runs on it.')
    refresh()
  }

  if (status.house) {
    return <p className="text-sm">Atmors runs on the house Gemini keys, with no monthly limit. {status.used.toLocaleString()} AI actions so far this month.</p>
  }
  return (
    <div className="space-y-4 text-sm">
      {!status.enabled && <p className="text-ink-soft">AI features switch on once Atmors approves your company.</p>}
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <p className="font-medium">{ownKey ? 'Included AI actions' : 'AI actions this month'}</p>
          <p className="tabular-nums text-ink-soft">{status.used.toLocaleString()}{limit !== null ? ` of ${limit.toLocaleString()}` : ''}</p>
        </div>
        {limit !== null && (
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={status.used} aria-label="AI actions used this month">
            <div className={`h-full rounded-full ${pct >= 90 ? 'bg-warn' : 'bg-brand'}`} style={{ width: `${pct}%` }} />
          </div>
        )}
        <p className="hint">
          One action is one AI request: a DM or reply, a post, an idea list, an audit step or an image. Failed requests don&apos;t count. Resets on {resetsOn}.
          {breakdown.length > 0 && <> This month: {breakdown.map(([f, n]) => `${FEATURE[f] ?? f} ${n}`).join(', ')}.</>}
        </p>
      </div>

      <div className="border-t border-line pt-4">
        <p className="font-medium">Your own Gemini key</p>
        {ownKey ? (
          <p className="mt-1">
            Scout, Content and Audit run on your key ending <code className="font-mono">…{status.key_hint}</code>, with no limit from us ({status.own_key_actions.toLocaleString()} actions this month).
            Google bills or limits that key directly. Images still use your included actions.
          </p>
        ) : (
          <p className="mt-1 text-ink-soft">Add one to keep using Scout, Content and Audit past the included actions. Google&apos;s free tier is enough for most small teams.</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {!open && <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(true)}>{ownKey ? 'Replace key' : 'Add your key'}</button>}
          {ownKey && (
            <ActionDialog
              trigger="Remove key"
              triggerClass="btn-ghost btn-sm text-danger"
              title="Remove your Gemini key?"
              description="AI goes back to your included monthly actions. You can add a key again any time."
              confirmLabel="Remove key"
              confirmClass="btn-danger"
              onConfirm={async () => {
                const res = await api('/api/settings/ai', 'DELETE')
                if (!res.ok) return res.message
                toast('Gemini key removed')
                return null
              }}
            />
          )}
        </div>
        {open && (
          <form onSubmit={save} className="mt-3 space-y-3">
            <ol className="list-decimal space-y-1.5 pl-5 text-ink-soft">
              <li>Open <a className="link" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio → API keys</a> and sign in with a Google account.</li>
              <li>Press <b>Create API key</b>, pick or create a project, and copy the key.</li>
              <li>Paste it below and press <b>Save key</b>.</li>
            </ol>
            <label className="block">
              <span className="label">Gemini API key</span>
              <input type="password" autoComplete="off" spellCheck={false} className="input font-mono text-xs" value={token}
                onChange={(e) => setToken(e.target.value)} placeholder="AIza…" required minLength={20} />
            </label>
            <p className="muted">We check it with Google, then store it encrypted. It&apos;s never shown again.</p>
            <div className="flex gap-2">
              <button type="submit" className="btn-primary" disabled={busy || token.trim().length < 20}>{busy ? 'Checking…' : 'Save key'}</button>
              <button type="button" className="btn-ghost" onClick={() => { setOpen(false); setToken('') }}>Cancel</button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
