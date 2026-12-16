'use client'
// Admin controls for the Docs library: upload a file, add a link, delete.
// Size/type checked here for UX; enforced by bucket config + Storage RLS +
// register_doc_file() on the server.  Tags: SEC-FILES UX-CONFIRM
import { useId, useRef, useState } from 'react'
import { getBrowserClient } from '@/lib/supabase/browser'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { ActionDialog } from '@/components/ui/action-dialog'
import { ALLOWED_DOC_TYPES, MAX_DOC_BYTES, safeFilename } from '@/lib/validation/schemas'
import { useRefresh } from '@/lib/client/use-refresh'

export function UploadDoc({ organizationId }: { organizationId: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null
    setError(null)
    if (f && !(ALLOWED_DOC_TYPES as readonly string[]).includes(f.type)) { e.target.value = ''; return setError('That file type is not allowed.') }
    if (f && f.size > MAX_DOC_BYTES) { e.target.value = ''; return setError('Files must be 25 MB or smaller.') }
    setFile(f)
    if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ''))
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || !file) return
    const form = e.currentTarget
    const description = String(new FormData(form).get('description') ?? '')
    setBusy(true)
    setError(null)
    const name = safeFilename(file.name)
    const path = `${organizationId}/${crypto.randomUUID()}/${name}`
    const up = await getBrowserClient().storage.from('team-docs').upload(path, file, { contentType: file.type, upsert: false })
    if (up.error) {
      setBusy(false)
      return setError('Upload failed. Check your connection and try again.')
    }
    const r = await api('/api/docs', 'POST', { kind: 'file', title, description, storage_path: path, filename: name, content_type: file.type, size_bytes: file.size })
    setBusy(false)
    if (!r.ok) return setError(r.details?.[0]?.message ?? r.message)
    form.reset()
    setFile(null)
    setTitle('')
    ref.current?.close()
    toast(`Uploaded ${title}`)
    refresh()
  }

  return (
    <>
      <button type="button" className="btn-primary" onClick={() => { setError(null); ref.current?.showModal() }}>Upload file</button>
      <dialog ref={ref} aria-labelledby={`${id}-t`} className="sheet">
        <form onSubmit={submit} className="space-y-4 p-5">
          <h2 id={`${id}-t`} className="h2">Upload a file</h2>
          <div>
            <label htmlFor={`${id}-file`} className="label">File<span className="text-danger"> *</span></label>
            <input id={`${id}-file`} type="file" required className="input" onChange={pick} accept={ALLOWED_DOC_TYPES.join(',')} />
            <p className="hint">PDF, Word, Excel, PowerPoint, images, CSV, TXT or ZIP · max 25 MB · visible to everyone on the team.</p>
          </div>
          <div>
            <label htmlFor={`${id}-title`} className="label">Title<span className="text-danger"> *</span></label>
            <input id={`${id}-title`} required maxLength={200} className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label htmlFor={`${id}-desc`} className="label">Description</label>
            <textarea id={`${id}-desc`} name="description" rows={3} maxLength={1000} className="input" />
          </div>
          {error && <p role="alert" className="field-error text-sm">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy || !file} aria-busy={busy}>{busy ? 'Uploading…' : 'Upload'}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

export function AddLink() {
  return (
    <ActionDialog
      trigger="Add link"
      title="Add a link"
      description="Google Docs, Drive, Notion, Figma… anything starting with https://"
      confirmLabel="Add link"
      fields={[
        { name: 'title', label: 'Title', required: true },
        { name: 'url', label: 'Link', type: 'url', required: true, placeholder: 'https://docs.google.com/…' },
        { name: 'description', label: 'Description', type: 'textarea' },
      ]}
      onConfirm={async (v) => {
        const r = await api('/api/docs', 'POST', { kind: 'link', title: v.title, url: v.url, description: v.description ?? '' })
        if (!r.ok) return r.details?.[0]?.message ?? r.message
        toast('Link added')
        return null
      }}
    />
  )
}

export function DeleteDoc({ id, title }: { id: string; title: string }) {
  return (
    <ActionDialog
      trigger="Delete"
      triggerClass="btn-ghost min-h-10 md:min-h-8 px-2 py-1 text-danger"
      title={`Delete “${title}”?`}
      description="It’s removed for everyone on the team. This can’t be undone."
      confirmLabel="Delete"
      confirmClass="btn-danger"
      onConfirm={async () => {
        const r = await api(`/api/docs/${id}`, 'DELETE')
        if (!r.ok) return r.message
        toast(`Deleted ${title}`)
        return null
      }}
    />
  )
}
