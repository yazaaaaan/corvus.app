'use client'
// Tags: FR-002 FR-008 UX-CONFIRM
import { useId, useRef, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { ASSIGNABLE_ROLES, type Role } from '@/lib/types'
import { ActionDialog } from '@/components/ui/action-dialog'
import { Notice } from '@/components/ui/states'
import { zonedLocalToUtc } from '@/lib/dates'
import { useRefresh } from '@/lib/client/use-refresh'

export function InviteForm({ memberOnly = false }: { memberOnly?: boolean }) {
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form)
    setBusy(true)
    const r = await api<{
      email_sent: boolean
      email_issue: 'not_configured' | 'bad_key' | 'already_registered' | 'send_failed' | null
      diagnostics?: { configured_key: string; supabase_error: string | null }
    }>(
      '/api/team/invitations', 'POST', { email: fd.get('email'), role: memberOnly ? 'member' : fd.get('role') })
    setBusy(false)
    if (!r.ok) return setMsg({ tone: 'error', text: r.details?.[0]?.message ?? r.message })
    const text = {
      sent: 'Invitation email sent.',
      already_registered: 'Invitation recorded. This person already has an account: they can sign in from the login page and accept it.',
      not_configured: 'Invitation recorded, but NO email was sent: the server has no Supabase service role key set. Add it in your hosting settings (environment variables), redeploy, then revoke and re-invite.',
      bad_key: 'Invitation recorded, but NO email was sent: the server’s Supabase service role key is wrong (Supabase refused it). In your hosting settings, paste the service_role / secret key from Supabase → Project Settings → API Keys, redeploy, then revoke and re-invite.',
      send_failed: 'Invitation recorded, but the email could not be sent. Check Supabase → Logs → Auth and your SMTP settings, then revoke and re-invite.',
    }[r.data.email_sent ? 'sent' : r.data.email_issue ?? 'send_failed']
    const d = r.data.diagnostics
    const detail = d ? ` [Server has: ${d.configured_key}${d.supabase_error ? ` · Supabase said: ${d.supabase_error}` : ''}]` : ''
    setMsg({ tone: r.data.email_sent || r.data.email_issue === 'already_registered' ? 'success' : 'error', text: text + detail })
    if (r.data.email_sent) toast(`Invitation sent to ${fd.get('email')}`)
    form.reset()
    refresh()
  }
  return (
    <form onSubmit={onSubmit} className={`grid gap-3 sm:items-end ${memberOnly ? 'sm:grid-cols-[1fr_auto]' : 'sm:grid-cols-[1fr_10rem_auto]'}`}>
      <div>
        <label htmlFor="inv-email" className="label">Email</label>
        <input id="inv-email" name="email" type="email" required maxLength={320} className="input" />
      </div>
      {!memberOnly && (
        <div>
          <label htmlFor="inv-role" className="label">Role</label>
          <select id="inv-role" name="role" className="input" defaultValue="member">
            {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r} className="capitalize">{r}</option>)}
          </select>
        </div>
      )}
      <button className="btn-primary" disabled={busy}>{busy ? 'Inviting…' : memberOnly ? 'Invite as member' : 'Invite'}</button>
      {msg && <div className={memberOnly ? 'sm:col-span-2' : 'sm:col-span-3'}><Notice tone={msg.tone}>{msg.text}</Notice></div>}
    </form>
  )
}

export function MemberControls({ userId, role, status, name, canChangeRole = true }: { userId: string; role: Role; status: 'active' | 'deactivated'; name: string; canChangeRole?: boolean }) {
  const patch = async (body: Record<string, string>) => {
    const r = await api(`/api/team/members/${userId}`, 'PATCH', body)
    if (!r.ok) return r.message
    toast(body.role ? `${name} is now ${body.role}` : body.status === 'active' ? `${name} reactivated` : `${name} deactivated`)
    return null
  }
  return (
    <div className="flex flex-wrap gap-2 md:justify-end">
      {canChangeRole && (
        <ActionDialog
          trigger="Change role"
          triggerClass="btn-ghost min-h-10 md:min-h-8 px-2 py-1"
          title={`Change role for ${name}`}
          confirmLabel="Save"
          fields={[{ name: 'role', label: 'Role', type: 'select', defaultValue: role, options: ASSIGNABLE_ROLES.map((r) => ({ value: r, label: r })) }]}
          onConfirm={(v) => patch({ role: v.role ?? role })}
        />
      )}
      {status === 'active' ? (
        <ActionDialog
          trigger="Deactivate"
          triggerClass="btn-ghost min-h-10 md:min-h-8 px-2 py-1 text-danger"
          title={`Deactivate ${name}?`}
          description="They immediately lose access to all protected data and actions. Their history is kept. Reassign their open tasks."
          confirmLabel="Deactivate"
          confirmClass="btn-danger"
          onConfirm={() => patch({ status: 'deactivated' })}
        />
      ) : (
        <>
          <ActionDialog
            trigger="Reactivate"
            triggerClass="btn-ghost min-h-10 md:min-h-8 px-2 py-1"
            title={`Reactivate ${name}?`}
            confirmLabel="Reactivate"
            onConfirm={() => patch({ status: 'active' })}
          />
          <ActionDialog
            trigger="Delete"
            triggerClass="btn-ghost min-h-10 md:min-h-8 px-2 py-1 text-danger"
            title={`Delete ${name} from the team list?`}
            description="They disappear from this list. Their past tasks, reports and history keep their name. You can invite them again later."
            confirmLabel="Delete"
            confirmClass="btn-danger"
            onConfirm={async () => {
              const r = await api(`/api/team/members/${userId}`, 'DELETE')
              if (!r.ok) return r.message
              toast(`${name} removed from the team`)
              return null
            }}
          />
        </>
      )}
    </div>
  )
}

export function RevokeInvite({ id }: { id: string }) {
  return (
    <ActionDialog
      trigger="Revoke"
      triggerClass="btn-ghost min-h-10 md:min-h-8 px-2 py-1 text-danger"
      title="Revoke this invitation?"
      confirmLabel="Revoke"
      confirmClass="btn-danger"
      onConfirm={async () => {
        const r = await api(`/api/team/invitations/${id}`, 'DELETE')
        if (!r.ok) return r.message
        toast('Invitation revoked')
        return null
      }}
    />
  )
}

// Admin: schedule a Meet/Zoom call, pick the time (org timezone) and who's invited.
export function ScheduleMeeting({ people, timeZone }: { people: { user_id: string; name: string }[]; timeZone: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const allPicked = people.length > 0 && picked.size === people.length
  const toggle = (uid: string) => setPicked((p) => { const n = new Set(p); if (n.has(uid)) n.delete(uid); else n.add(uid); return n })

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const fd = new FormData(form)
    if (!picked.size) return setError('Invite at least one person.')
    setBusy(true)
    setError(null)
    const r = await api('/api/team/meetings', 'POST', {
      title: fd.get('title'), link: fd.get('link'), notes: fd.get('notes'),
      starts_at: zonedLocalToUtc(String(fd.get('starts_local')), timeZone), invitee_ids: [...picked],
    })
    setBusy(false)
    if (!r.ok) return setError(r.details?.[0]?.message ?? r.message)
    form.reset()
    setPicked(new Set())
    ref.current?.close()
    toast('Meeting scheduled. Everyone invited was notified')
    refresh()
  }

  return (
    <>
      <button type="button" className="btn-primary" onClick={() => { setError(null); ref.current?.showModal() }}>Schedule team meeting</button>
      <dialog ref={ref} aria-labelledby={`${id}-t`} className="sheet">
        <form onSubmit={submit} className="space-y-4 p-5">
          <h2 id={`${id}-t`} className="h2">Schedule a team meeting</h2>
          <p className="muted text-sm">Create the call in Google Meet or Zoom, paste its link here, and everyone you invite gets a notification now and a reminder 15 minutes before it starts.</p>
          <div>
            <label htmlFor={`${id}-title`} className="label">Title<span className="text-danger"> *</span></label>
            <input id={`${id}-title`} name="title" required maxLength={200} className="input" placeholder="Weekly sync" />
          </div>
          <div>
            <label htmlFor={`${id}-link`} className="label">Meet / Zoom link<span className="text-danger"> *</span></label>
            <input id={`${id}-link`} name="link" type="url" required maxLength={2000} pattern="https://.*" className="input" placeholder="https://meet.google.com/abc-defg-hij" />
          </div>
          <div>
            <label htmlFor={`${id}-when`} className="label">Date and time ({timeZone})<span className="text-danger"> *</span></label>
            <input id={`${id}-when`} name="starts_local" type="datetime-local" required className="input" />
          </div>
          <fieldset>
            <legend className="label">Invite<span className="text-danger"> *</span></legend>
            <label className="flex min-h-10 items-center gap-2 font-medium">
              <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(people.map((p) => p.user_id)))} />
              Everyone
            </label>
            <div className="max-h-48 overflow-y-auto">
              {people.map((p) => (
                <label key={p.user_id} className="flex min-h-10 items-center gap-2">
                  <input type="checkbox" checked={picked.has(p.user_id)} onChange={() => toggle(p.user_id)} />
                  {p.name}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor={`${id}-notes`} className="label">Agenda / notes</label>
            <textarea id={`${id}-notes`} name="notes" rows={3} maxLength={2000} className="input" />
          </div>
          {error && <p role="alert" className="field-error text-sm">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy} aria-busy={busy}>{busy ? 'Sending…' : 'Schedule and notify'}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

export function CancelMeeting({ id, title }: { id: string; title: string }) {
  return (
    <ActionDialog
      trigger="Cancel meeting"
      triggerClass="btn-ghost min-h-10 md:min-h-8 px-2 py-1 text-danger"
      title={`Cancel “${title}”?`}
      description="Everyone invited gets a notification that it's cancelled."
      confirmLabel="Cancel meeting"
      confirmClass="btn-danger"
      onConfirm={async () => {
        const r = await api(`/api/team/meetings/${id}`, 'DELETE')
        if (!r.ok) return r.message
        toast('Meeting cancelled')
        return null
      }}
    />
  )
}

// Approve or reject a request to join (team owners).  Tags: FR-001 FR-002
export function JoinRequestControls({ id, name }: { id: string; name: string }) {
  const decide = (decision: 'approve' | 'reject') => async () => {
    const r = await api<{ status: 'approved' | 'rejected'; email_sent?: boolean; email_issue?: string | null }>(
      `/api/team/join-requests/${id}`, 'POST', { decision })
    if (!r.ok) return r.message
    if (r.data.status === 'rejected') toast(`${name}'s request was rejected`)
    else if (r.data.email_sent) toast(`${name} approved: sign-in email sent`)
    else toast(`${name} approved. The email didn't go out; they can sign in from the login page to join.`)
    return null
  }
  return (
    <div className="flex flex-wrap gap-2">
      <ActionDialog
        trigger="Approve"
        triggerClass="btn-primary min-h-10 md:min-h-8 px-3 py-1"
        title={`Approve ${name}?`}
        description="They get an email with a sign-in link and join the team as a member."
        confirmLabel="Approve"
        onConfirm={decide('approve')}
      />
      <ActionDialog
        trigger="Reject"
        triggerClass="btn-ghost min-h-10 md:min-h-8 px-2 py-1 text-danger"
        title={`Reject ${name}'s request?`}
        description="They aren't told. They can't ask again for 30 days."
        confirmLabel="Reject"
        confirmClass="btn-danger"
        onConfirm={decide('reject')}
      />
    </div>
  )
}
