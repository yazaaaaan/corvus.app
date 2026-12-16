'use client'
// Settings → Yung: create (shown once) or revoke the org's sync key.
// The key only lives in this component's state until the page is left.
// Tags: LEADS SEC-SECRETS UX-CONFIRM
import { useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { ActionDialog } from '@/components/ui/action-dialog'
import { useRefresh } from '@/lib/client/use-refresh'

export function YungSyncKey({ active }: { active: { hint: string; created: string; lastUsed: string | null } | null }) {
  const [key, setKey] = useState<string | null>(null)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const [copied, setCopied] = useState(false)

  async function create() {
    setBusy(true)
    const res = await api<{ key: string }>('/api/leads/sync-key', 'POST')
    setBusy(false)
    if (!res.ok) return toast(res.message, 'error')
    setKey(res.data.key)
    setCopied(false)
    refresh()
  }

  async function copy() {
    if (!key) return
    try {
      await navigator.clipboard.writeText(key)
      setCopied(true)
    } catch {
      toast('Copy failed — select the key and copy it by hand.', 'error')
    }
  }

  return (
    <div className="space-y-3">
      {key ? (
        <div className="rounded-lg border border-warn-line bg-warn-soft p-3">
          <p className="text-sm font-medium text-warn">Copy this key now. It won&apos;t be shown again.</p>
          <div className="mt-2 flex gap-2">
            <input readOnly value={key} aria-label="Yung sync key" className="input font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn-secondary shrink-0" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <p className="muted mt-2">Put it in <code>.env.local</code> on the Yung laptop as <code>YUNG_SYNC_KEY=…</code>, then restart <code>npm run yung:sync</code>.</p>
        </div>
      ) : active ? (
        <p className="text-sm">
          Active key ending <code className="font-mono">…{active.hint}</code>, created {active.created}
          {active.lastUsed ? `, last used ${active.lastUsed}` : ', not used yet'}.
        </p>
      ) : (
        <p className="text-sm text-ink-soft">No sync key yet.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {active ? (
          <ActionDialog
            trigger="Replace key"
            title="Replace the Yung sync key?"
            description="The current key stops working at once. Update .env.local on the laptop with the new one."
            confirmLabel="Replace key"
            onConfirm={async () => { await create(); return null }}
          />
        ) : (
          <button type="button" className="btn-primary" disabled={busy} onClick={create}>{busy ? 'Creating…' : 'Create sync key'}</button>
        )}
        {active && (
          <ActionDialog
            trigger="Revoke"
            triggerClass="btn-ghost text-danger"
            title="Revoke the Yung sync key?"
            description="Yung stops syncing until you create a new key. Leads already here stay visible."
            confirmLabel="Revoke key"
            confirmClass="btn-danger"
            onConfirm={async () => {
              const res = await api('/api/leads/sync-key', 'DELETE')
              if (!res.ok) return res.message
              setKey(null)
              toast('Sync key revoked')
              refresh()
              return null
            }}
          />
        )}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">Set up the laptop</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-ink-soft">
          <li>On the laptop where Yung runs, open this repo and run <code>npm ci</code> (Node 22.5 or newer).</li>
          <li>In <code>.env.local</code> set <code>NEXT_PUBLIC_SUPABASE_URL</code>, <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> and <code>YUNG_SYNC_KEY</code> (plus <code>YUNG_DIR</code> if Yung isn&apos;t in <code>C:\Users\Acer\yung</code>).</li>
          <li>Start Yung&apos;s dashboard: <code>yung dashboard</code>.</li>
          <li>Start the sync: <code>npm run yung:sync</code>. It syncs every 2 minutes; leave it running.</li>
        </ol>
        <p className="muted mt-2">Full guide: <code>docs/YUNG_SYNC.md</code>.</p>
      </details>
    </div>
  )
}
