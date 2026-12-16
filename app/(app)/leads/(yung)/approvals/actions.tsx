'use client'
// Approve / edit / reject a Yung draft. These only queue a decision; Yung
// applies it on its next sync. The database re-checks admin + pending state.
// Tags: LEADS UX-CONFIRM
import { useId, useRef, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'

const QUEUED = 'Queued — Yung applies it on next sync.'

// `pending` is the action in flight, so its button says what it's doing; it
// stays set until the refreshed page (with the decision) is on screen.
function useDecide() {
  const [working, setWorking] = useState<string | null>(null)
  const [refreshing, refresh] = useRefresh()
  const [last, setLast] = useState<string | null>(null)
  const pending = working ?? (refreshing ? last : null)
  async function decide(body: { action: string } & Record<string, unknown>) {
    if (pending) return null
    setWorking(body.action)
    setLast(body.action)
    const res = await api('/api/leads/decisions', 'POST', body)
    setWorking(null)
    if (!res.ok) { toast(res.message, 'error'); return res.message }
    toast(QUEUED)
    refresh()
    return null
  }
  return { busy: pending !== null, pending, decide }
}

export function DraftActions({ id, kind, subject, body }: { id: string; kind: string; subject: string; body: string }) {
  const { busy, pending, decide } = useDecide()
  const ref = useRef<HTMLDialogElement>(null)
  const fid = useId()
  const [error, setError] = useState<string | null>(null)
  const isReply = kind === 'reply'

  async function saveEdit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setError(null)
    const err = await decide({ action: 'edit', ids: [id], subject: isReply ? subject : String(f.get('subject') ?? ''), body: String(f.get('body') ?? '') })
    if (err) setError(err)
    else ref.current?.close()
  }

  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => decide({ action: 'approve', ids: [id] })}>{pending === 'approve' ? 'Approving…' : 'Approve'}</button>
      <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => { setError(null); ref.current?.showModal() }}>Edit</button>
      <button type="button" className="btn-ghost btn-sm text-danger" disabled={busy} onClick={() => decide({ action: 'reject', ids: [id] })}>{pending === 'reject' ? 'Rejecting…' : 'Reject'}</button>

      <dialog ref={ref} aria-labelledby={`${fid}-h`} className="sheet sm:w-[min(44rem,calc(100vw-2rem))]">
        <form onSubmit={saveEdit} className="space-y-3 p-4">
          <h2 id={`${fid}-h`} className="h2">Edit {isReply ? 'reply' : 'email'}</h2>
          <p className="muted">Yung saves your text and keeps it waiting for approval. Approve it afterwards to send.</p>
          <div>
            <label htmlFor={`${fid}-s`} className="label">Subject{isReply && ' (kept so the reply stays in their thread)'}</label>
            <input id={`${fid}-s`} name="subject" className="input" defaultValue={subject} maxLength={300} required={!isReply} readOnly={isReply} aria-readonly={isReply} />
          </div>
          <div>
            <label htmlFor={`${fid}-b`} className="label">Body</label>
            <textarea id={`${fid}-b`} name="body" className="input min-h-72 font-mono text-sm" defaultValue={body} maxLength={20000} required />
          </div>
          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Queue edit'}</button>
          </div>
        </form>
      </dialog>
    </div>
  )
}

/** Approve every draft shown for one prospect (never everything at once). */
export function ApproveAllForProspect({ ids }: { ids: string[] }) {
  const { busy, decide } = useDecide()
  if (ids.length < 2) return null
  return (
    <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => decide({ action: 'approve', ids: ids.slice(0, 10) })}>
      {busy ? 'Approving…' : `Approve all ${ids.length} for this prospect`}
    </button>
  )
}
