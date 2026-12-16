// PATCH  /api/help/replies/:replyId — author edits their reply
// DELETE /api/help/replies/:replyId — author deletes it (placeholder stays)
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { helpMessageSchema } from '@/lib/validation/schemas'

export const PATCH = route<{ replyId: string }, typeof helpMessageSchema>({ body: helpMessageSchema, limit: 30 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('edit_help_reply', { p_reply_id: requireUuid(params.replyId), p_body: body.message })),
)

export const DELETE = route<{ replyId: string }>({ limit: 30 }, async ({ params, supabase }) => {
  unwrap(await supabase.rpc('delete_help_reply', { p_reply_id: requireUuid(params.replyId) }))
  return { ok: true }
})
