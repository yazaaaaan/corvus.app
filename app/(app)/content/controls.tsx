'use client'
// Content forms and buttons: add/edit people and posts, move a post along the
// board, delete. Every change goes through the API; the database re-checks
// that the caller is an admin.  Tags: CONTENT UX-CONFIRM UX-STATES
import { useId, useRef, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'
import { ActionDialog } from '@/components/ui/action-dialog'
import { IconTrash } from '@/components/ui/icons'
import { STAGE_LABEL, STAGES, stepStage, type ContentPerson, type ContentPost, type Kind, type Stage } from '@/lib/content/types'

type Member = { id: string; name: string }

function useSave() {
  const [working, setWorking] = useState(false)
  const [refreshing, refresh] = useRefresh()
  async function save(path: string, body: Record<string, unknown>, done: string, method: 'POST' | 'DELETE' = 'POST') {
    setWorking(true)
    const res = await api(path, method, body)
    setWorking(false)
    if (!res.ok) return res.message
    toast(done)
    refresh()
    return null
  }
  return { busy: working || refreshing, save }
}

export function PersonDialog({ person, kind, members, trigger, triggerClass = 'btn-primary' }: {
  person?: ContentPerson; kind: Kind; members: Member[]; trigger: string; triggerClass?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const fid = useId()
  const { busy, save } = useSave()
  const [error, setError] = useState<string | null>(null)
  const k = person?.kind ?? kind

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    const v = (n: string) => String(f.get(n) ?? '')
    setError(null)
    const err = await save('/api/content/people', {
      id: person?.id ?? null, kind: v('kind') || k, name: v('name'), linkedin_url: v('linkedin_url'), role: v('role'),
      posts_per_week: Number(v('posts_per_week') || 0), status: v('status') || 'active', start_date: v('start_date') || null,
      writer_id: v('writer_id') || null, designer_id: v('designer_id') || null, notes: v('notes'),
    }, person ? 'Saved' : `${v('name')} added`)
    if (err) setError(err)
    else { ref.current?.close(); if (!person) form.reset() }
  }

  const memberSelect = (name: string, label: string, value: string | null) => (
    <div>
      <label htmlFor={`${fid}-${name}`} className="label">{label}</label>
      <select id={`${fid}-${name}`} name={name} className="input" defaultValue={value ?? ''}>
        <option value="">— not set —</option>
        {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
    </div>
  )

  return (
    <>
      <button type="button" className={triggerClass} onClick={() => { setError(null); ref.current?.showModal() }}>{trigger}</button>
      <dialog ref={ref} aria-labelledby={`${fid}-h`} className="sheet sm:w-[min(40rem,calc(100vw-2rem))]">
        <form onSubmit={submit} className="space-y-3 p-4">
          <h2 id={`${fid}-h`} className="h2">{person ? `Edit ${person.name}` : k === 'client' ? 'Add a client' : 'Add an in-house person'}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${fid}-n`} className="label">Name</label>
              <input id={`${fid}-n`} name="name" className="input" required maxLength={120} defaultValue={person?.name} autoComplete="off" />
            </div>
            <div>
              <label htmlFor={`${fid}-r`} className="label">{k === 'client' ? 'Company / role' : 'Role'}</label>
              <input id={`${fid}-r`} name="role" className="input" maxLength={200} defaultValue={person?.role} autoComplete="off" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={`${fid}-u`} className="label">LinkedIn profile</label>
              <input id={`${fid}-u`} name="linkedin_url" className="input" maxLength={500} defaultValue={person?.linkedin_url}
                placeholder="https://www.linkedin.com/in/…" inputMode="url" autoComplete="off" />
            </div>
            <div>
              <label htmlFor={`${fid}-p`} className="label">Posts per week</label>
              <input id={`${fid}-p`} name="posts_per_week" type="number" min={0} max={21} className="input" defaultValue={person?.posts_per_week ?? 3} required />
            </div>
            <div>
              <label htmlFor={`${fid}-s`} className="label">Status</label>
              <select id={`${fid}-s`} name="status" className="input" defaultValue={person?.status ?? 'active'}>
                <option value="active">Active</option><option value="paused">Paused</option><option value="ended">Ended</option>
              </select>
            </div>
            {memberSelect('writer_id', 'Writer', person?.writer_id ?? null)}
            {memberSelect('designer_id', 'Designer', person?.designer_id ?? null)}
            {k === 'client' && (
              <div>
                <label htmlFor={`${fid}-d`} className="label">Start date</label>
                <input id={`${fid}-d`} name="start_date" type="date" className="input" defaultValue={person?.start_date ?? ''} />
              </div>
            )}
            {person && (
              <div>
                <label htmlFor={`${fid}-k`} className="label">Section</label>
                <select id={`${fid}-k`} name="kind" className="input" defaultValue={person.kind}>
                  <option value="inhouse">In-house</option><option value="client">Clients</option>
                </select>
              </div>
            )}
          </div>
          <div>
            <label htmlFor={`${fid}-x`} className="label">Notes</label>
            <textarea id={`${fid}-x`} name="notes" className="input min-h-20" maxLength={2000} defaultValue={person?.notes} />
          </div>
          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : person ? 'Save' : 'Add'}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

export function PostDialog({ post, personId, members, trigger, triggerClass = 'btn-primary', defaultStage = 'idea' }: {
  post?: ContentPost; personId: string; members: Member[]; trigger: string; triggerClass?: string; defaultStage?: Stage
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const fid = useId()
  const { busy, save } = useSave()
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    const v = (n: string) => String(f.get(n) ?? '')
    setError(null)
    const err = await save('/api/content/posts', {
      id: post?.id ?? null, person_id: personId, topic: v('topic'), stage: v('stage'), due_date: v('due_date') || null,
      owner_id: v('owner_id') || null, notes: v('notes'), post_url: v('post_url'), media_url: v('media_url'),
    }, post ? 'Post saved' : 'Post added')
    if (err) setError(err)
    else { ref.current?.close(); if (!post) form.reset() }
  }

  return (
    <>
      <button type="button" className={triggerClass} onClick={() => { setError(null); ref.current?.showModal() }}>{trigger}</button>
      <dialog ref={ref} aria-labelledby={`${fid}-h`} className="sheet sm:w-[min(40rem,calc(100vw-2rem))]">
        <form onSubmit={submit} className="space-y-3 p-4">
          <h2 id={`${fid}-h`} className="h2">{post ? 'Edit post' : 'Add a post'}</h2>
          <div>
            <label htmlFor={`${fid}-t`} className="label">Topic</label>
            <input id={`${fid}-t`} name="topic" className="input" required maxLength={300} defaultValue={post?.topic} autoComplete="off"
              placeholder="e.g. 3 lessons from our first 100 customers" />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={`${fid}-s`} className="label">Stage</label>
              <select id={`${fid}-s`} name="stage" className="input" defaultValue={post?.stage ?? defaultStage}>
                {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`${fid}-d`} className="label">Due</label>
              <input id={`${fid}-d`} name="due_date" type="date" className="input" defaultValue={post?.due_date ?? ''} />
            </div>
            <div>
              <label htmlFor={`${fid}-o`} className="label">Responsible</label>
              <select id={`${fid}-o`} name="owner_id" className="input" defaultValue={post?.owner_id ?? ''}>
                <option value="">— not set —</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor={`${fid}-n`} className="label">Notes for the writer</label>
            <textarea id={`${fid}-n`} name="notes" className="input min-h-28" maxLength={4000} defaultValue={post?.notes} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${fid}-u`} className="label">Live post link</label>
              <input id={`${fid}-u`} name="post_url" className="input" maxLength={1000} defaultValue={post?.post_url} placeholder="https://www.linkedin.com/posts/…" inputMode="url" />
            </div>
            <div>
              <label htmlFor={`${fid}-m`} className="label">Media link</label>
              <input id={`${fid}-m`} name="media_url" className="input" maxLength={1000} defaultValue={post?.media_url} placeholder="https://…" inputMode="url" />
            </div>
          </div>
          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : post ? 'Save' : 'Add post'}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

/** ‹ previous stage · next stage › */
export function StageMover({ id, stage }: { id: string; stage: Stage }) {
  const { busy, save } = useSave()
  const prev = stepStage(stage, -1)
  const next = stepStage(stage, 1)
  const move = async (to: Stage) => { const err = await save(`/api/content/posts/${id}/stage`, { stage: to }, `Moved to ${STAGE_LABEL[to]}`); if (err) toast(err, 'error') }
  return (
    <span className="inline-flex items-center gap-1">
      {prev && <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => move(prev)} title={`Back to ${STAGE_LABEL[prev]}`} aria-label={`Back to ${STAGE_LABEL[prev]}`}>‹</button>}
      {next && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => move(next)}>{busy ? 'Moving…' : `${STAGE_LABEL[next]} ›`}</button>}
    </span>
  )
}

export function DeleteBin({ path, label, title, description }: { path: string; label: string; title: string; description: string }) {
  return (
    <ActionDialog trigger={<IconTrash className="size-4" />} triggerLabel={label} triggerClass="icon-btn text-danger hover:text-danger"
      title={title} description={description} confirmLabel="Delete" confirmClass="btn-danger"
      onConfirm={async () => { const r = await api(path, 'DELETE'); return r.ok ? null : r.message }} />
  )
}
