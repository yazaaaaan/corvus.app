'use client'
// Settings → Calendly: paste this company's own personal access token, replace
// it or disconnect. The token is sent once to the server, which checks it with
// Calendly and stores it encrypted; it is never shown again.
// Tags: MEETINGS SEC-SECRETS UX-CONFIRM
import { useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { ActionDialog } from '@/components/ui/action-dialog'
import { useRefresh } from '@/lib/client/use-refresh'
import { SyncNowButton } from '../meetings/controls'

type Connected = { account: string; hint: string; serverToken: boolean; lastSynced: string | null; error: string | null }

export function CalendlyConnect({ connected }: { connected: Connected | null }) {
  const [token, setToken] = useState('')
  const [open, setOpen] = useState(!connected)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing

  async function connect(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    const res = await api<{ ok: boolean; new?: number; error?: string }>('/api/meetings/link', 'POST', { token: token.trim() })
    setBusy(false)
    if (!res.ok) return toast(res.message, 'error')
    setToken('')
    setOpen(false)
    toast(res.data.ok ? 'Calendly connected and synced' : `Connected, but the first sync failed: ${res.data.error}`, res.data.ok ? 'success' : 'error')
    refresh()
  }

  return (
    <div className="space-y-3 text-sm">
      {connected && (
        <div className="space-y-2">
          <p>
            Connected{connected.account && <> to <b>{connected.account}</b></>}
            {connected.serverToken ? ' (using the server’s token)' : connected.hint ? <> with the token ending <code className="font-mono">…{connected.hint}</code></> : null}.{' '}
            {connected.lastSynced ? `Last synced ${connected.lastSynced}.` : 'Not synced yet.'}
          </p>
          {connected.error && <p className="text-danger">Last sync failed: {connected.error}</p>}
          <div className="flex flex-wrap gap-2">
            <SyncNowButton />
            {!open && <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(true)}>Replace token</button>}
            <ActionDialog
              trigger="Disconnect"
              triggerClass="btn-ghost btn-sm text-danger"
              title="Disconnect Calendly?"
              description="New bookings stop showing in Meetings. Meetings already here stay, and you can connect again any time."
              confirmLabel="Disconnect"
              confirmClass="btn-danger"
              onConfirm={async () => {
                const res = await api('/api/meetings/link', 'DELETE')
                if (!res.ok) return res.message
                toast('Calendly disconnected')
                return null
              }}
            />
          </div>
        </div>
      )}
      {open && (
        <form onSubmit={connect} className="space-y-3">
          <ol className="list-decimal space-y-1.5 pl-5 text-ink-soft">
            <li>Sign in to Calendly with the account your prospects book on.</li>
            <li>Go to <b>Integrations → API &amp; Webhooks → Personal access tokens → Generate new token</b>. Name it “OPS” and copy it.</li>
            <li>Paste it below and press <b>Connect Calendly</b>.</li>
          </ol>
          <label className="block">
            <span className="label">Calendly personal access token</span>
            <input type="password" autoComplete="off" spellCheck={false} className="input font-mono text-xs" value={token}
              onChange={(e) => setToken(e.target.value)} placeholder="eyJraWQiOi…" required minLength={20} />
          </label>
          <p className="muted">It&apos;s stored encrypted and only used to read your bookings. It&apos;s never shown again.</p>
          <div className="flex gap-2">
            <button type="submit" className="btn-primary" disabled={busy || token.trim().length < 20}>{busy ? 'Connecting…' : 'Connect Calendly'}</button>
            {connected && <button type="button" className="btn-ghost" onClick={() => { setOpen(false); setToken('') }}>Cancel</button>}
          </div>
        </form>
      )}
    </div>
  )
}
