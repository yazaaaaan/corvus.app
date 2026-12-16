// POST /api/tasks/:id/attachments — register a file the client uploaded to the
// private bucket (Storage RLS already restricted the upload).  Tags: FR-014 SEC-FILES
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { attachmentSchema } from '@/lib/validation/schemas'

export const POST = route<{ id: string }, typeof attachmentSchema>({ body: attachmentSchema, limit: 30 }, async ({ params, body, supabase }) =>
  unwrap(
    await supabase.rpc('register_task_attachment', {
      p_task_id: requireUuid(params.id),
      p_storage_path: body.storage_path,
      p_filename: body.filename,
      p_content_type: body.content_type,
      p_size_bytes: body.size_bytes,
    }),
  ),
)
