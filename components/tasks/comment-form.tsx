// Progress notes, comments and deliverable links.  Tags: FR-005
'use client'
import { useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'

export function CommentForm({ taskId }: { taskId: string }) {
  const [kind, setKind] = useState<'comment' | 'progress' | 'deliverable_link'>('progress')
  const [error, setError] = useState<string | null>(null)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form)
    setBusy(true)
    setError(null)
    const res = await api(`/api/tasks/${taskId}/comments`, 'POST', {
      kind,
      body: String(fd.get('body') ?? ''),
      url: kind === 'deliverable_link' ? String(fd.get('url') ?? '') || null : null,
    })
    setBusy(false)
    if (!res.ok) return setError(res.details?.[0]?.message ?? res.message)
    form.reset()
    toast(kind === 'deliverable_link' ? 'Deliverable link added' : kind === 'progress' ? 'Progress note added' : 'Comment posted')
    refresh()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="sr-only">Entry type</legend>
        {(['progress', 'comment', 'deliverable_link'] as const).map((k) => (
          <label key={k} className="flex items-center gap-1">
            <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} />
            {k === 'progress' ? 'Progress note' : k === 'comment' ? 'Comment' : 'Deliverable link'}
          </label>
        ))}
      </fieldset>
      {kind === 'deliverable_link' && (
        <div>
          <label htmlFor="c-url" className="label">Link (https://)</label>
          <input id="c-url" name="url" type="url" required pattern="https://.*" maxLength={2000} className="input" />
        </div>
      )}
      <div>
        <label htmlFor="c-body" className="label">{kind === 'deliverable_link' ? 'Description' : 'Message'}</label>
        <textarea id="c-body" name="body" rows={3} required maxLength={5000} className="input" />
      </div>
      {error && <p role="alert" className="field-error">{error}</p>}
      <button className="btn-secondary" disabled={busy}>{busy ? 'Posting…' : 'Post'}</button>
    </form>
  )
}
