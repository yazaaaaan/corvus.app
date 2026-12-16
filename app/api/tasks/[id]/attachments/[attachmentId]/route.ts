// GET /api/tasks/:id/attachments/:attachmentId — 60-second signed download URL.
// Access is decided by RLS on task_attachments AND storage.objects; the file is
// forced to download (never rendered inline on our origin).   Tags: FR-014 SEC-FILES
import { NextResponse } from 'next/server'
import { route, unwrap } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { requireUuid } from '@/lib/api/params'

export const GET = route<{ id: string; attachmentId: string }>({ limit: 60 }, async ({ params, supabase }) => {
  const att = unwrap(
    await supabase
      .from('task_attachments')
      .select('storage_path,filename')
      .eq('id', requireUuid(params.attachmentId))
      .eq('task_id', requireUuid(params.id))
      .maybeSingle<{ storage_path: string; filename: string }>(),
  )
  if (!att) throw new ApiError(404, 'not_found', 'Attachment not found.')
  const { data, error } = await supabase.storage
    .from('task-attachments')
    .createSignedUrl(att.storage_path, 60, { download: att.filename })
  if (error || !data) throw new ApiError(404, 'not_found', 'Attachment not found.')
  return NextResponse.redirect(data.signedUrl, {
    status: 303,
    headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  })
})
