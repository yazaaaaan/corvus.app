'use client'
import { useState } from 'react'
import { api } from '@/lib/client/api'

export function AcceptInvitation({ id }: { id: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="text-right">
      <button
        className="btn-primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          const r = await api(`/api/invitations/${id}/accept`)
          // Straight to "set a password" so future sign-ins need no email.
          if (r.ok) window.location.assign('/settings?welcome=1#password')
          else { setError(r.message); setBusy(false) }
        }}
      >
        Accept invitation
      </button>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  )
}
