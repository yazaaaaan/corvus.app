'use client'
// Tags: FR-001
import { useState } from 'react'
import { api } from '@/lib/client/api'
import { Notice } from '@/components/ui/states'

export function CreateCompany({ suggested, zones }: { suggested: string; zones: string[] }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const guess = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'Asia/Kolkata'
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        setBusy(true)
        setError(null)
        const r = await api('/api/onboarding/company', 'POST', { name: fd.get('name'), timezone: fd.get('timezone') })
        if (!r.ok) { setBusy(false); return setError(r.details?.[0]?.message ?? r.message) }
        // Next: a password so signing in needs no email, then the setup checklist.
        window.location.assign('/settings?welcome=1#password')
      }}
    >
      <div>
        <label htmlFor="c-name" className="label">Company name</label>
        <input id="c-name" name="name" required maxLength={120} defaultValue={suggested} className="input" />
      </div>
      <div>
        <label htmlFor="c-tz" className="label">Time zone</label>
        <select id="c-tz" name="timezone" defaultValue={zones.includes(guess) ? guess : 'Asia/Kolkata'} className="input">
          {zones.map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
        <p className="hint">Sets your team&apos;s working day for reports and deadlines.</p>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <button className="btn-primary w-full" disabled={busy} aria-busy={busy}>{busy ? 'Creating…' : 'Create company'}</button>
      <p className="muted text-sm">You&apos;ll be the owner. Invite your team from Team once you&apos;re in. Your 30-day free trial starts now, AI included.</p>
    </form>
  )
}
