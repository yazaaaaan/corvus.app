'use client'
// Scout "Qualified replies": paste the prospect's newest LinkedIn reply;
// Gemini 3.8 Flash reads the whole conversation, judges it and drafts our next
// message, which the person edits, copies and sends by hand on LinkedIn. Their reply is untrusted and only ever shown
// as plain text.  Tags: LEADS SEC-XSS UX-STATES
import { useId, useRef, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'
import type { LinkedinLead } from '@/lib/linkedin/message'
import { isLeadRow, useScout } from './store'

/** "Paste their reply" (or "New reply" when one was judged before). */
export function PasteReplyDialog({ id, name, again, ready, attempt = 1 }: { id: string; name: string; again: boolean; ready: boolean; attempt?: number }) {
  const store = useScout()
  const ref = useRef<HTMLDialogElement>(null)
  const fid = useId()
  const [text, setText] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing

  async function judge(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setWorking(true)
    const res = await api<LinkedinLead>(`/api/leads/linkedin/${id}/reply`, 'POST', { reply: text }, { timeoutMs: 80_000 })
    setWorking(false)
    if (!res.ok) return setError(res.message)
    toast(res.data.status === 'interested' ? 'Qualified — moved to Interested. Check the drafted reply.' : 'Judged — check the drafted reply.')
    ref.current?.close()
    // The database sent back the judged prospect: show it, with their reply in the conversation.
    if (store && isLeadRow(res.data)) {
      store.addMessage({ lead_id: id, direction: 'in', body: text, created_at: new Date().toISOString(), attempt, kind: 'reply' })
      store.apply(res.data)
    } else refresh()
    setText('')
  }

  return (
    <>
      <button type="button" className={again ? 'btn-secondary btn-sm' : 'btn-primary btn-sm'} disabled={!ready}
        title={ready ? undefined : 'Gemini isn’t connected yet (GEMINI_API_KEY)'} onClick={() => { setError(null); ref.current?.showModal() }}>
        {again ? 'They replied again' : 'Paste their reply'}
      </button>
      <dialog ref={ref} aria-labelledby={`${fid}-h`} className="sheet sm:w-[min(40rem,calc(100vw-2rem))]" onCancel={(e) => { if (busy) e.preventDefault() }}>
        <form onSubmit={judge} className="space-y-3 p-4">
          <h2 id={`${fid}-h`} className="h2">{name}’s reply</h2>
          <p className="muted">Copy their newest message from LinkedIn and paste it here. Scout reads the whole conversation, judges whether they’re qualified and drafts your next message.</p>
          <label htmlFor={`${fid}-t`} className="sr-only">Their reply</label>
          <textarea id={`${fid}-t`} className="input min-h-36" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} required disabled={busy} />
          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy || !text.trim()}>{working ? 'Scout is reading…' : refreshing ? 'Loading…' : 'Judge and draft reply'}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}
