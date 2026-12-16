// Upload a deliverable to the PRIVATE bucket, then register its metadata.
// Size/type checked here for UX, enforced by bucket config + Storage RLS +
// register_task_attachment() on the server.   Tags: FR-014 SEC-FILES
'use client'
import { useState } from 'react'
import { getBrowserClient } from '@/lib/supabase/browser'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { ALLOWED_ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES, safeFilename } from '@/lib/validation/schemas'
import { useRefresh } from '@/lib/client/use-refresh'

export function AttachmentUpload({ taskId, organizationId }: { taskId: string; organizationId: string }) {
  const [error, setError] = useState<string | null>(null)
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    if (!(ALLOWED_ATTACHMENT_TYPES as readonly string[]).includes(file.type)) return setError('That file type is not allowed.')
    if (file.size > MAX_ATTACHMENT_BYTES) return setError('Files must be 10 MB or smaller.')
    setBusy(true)
    const name = safeFilename(file.name)
    const path = `${organizationId}/${taskId}/${crypto.randomUUID()}/${name}`
    const up = await getBrowserClient().storage.from('task-attachments').upload(path, file, { contentType: file.type, upsert: false })
    if (up.error) {
      setBusy(false)
      return setError('Upload failed. You may not have permission to attach files to this task.')
    }
    const res = await api(`/api/tasks/${taskId}/attachments`, 'POST', { storage_path: path, filename: name, content_type: file.type, size_bytes: file.size })
    setBusy(false)
    if (!res.ok) return setError(res.message)
    toast(`Attached ${name}`)
    refresh()
  }

  return (
    <div>
      <label className="btn-secondary cursor-pointer">
        {busy ? 'Uploading…' : 'Attach file'}
        <input type="file" className="sr-only" disabled={busy} onChange={onChange} accept={ALLOWED_ATTACHMENT_TYPES.join(',')} />
      </label>
      <p className="hint">PDF, images, Office docs, CSV, TXT or ZIP · max 10 MB · private to people who can see this task.</p>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  )
}
