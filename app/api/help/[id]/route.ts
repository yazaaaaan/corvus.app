// PATCH  /api/help/:id — asker edits their request message
// DELETE /api/help/:id — asker deletes the request (and its thread)
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { helpMessageSchema } from '@/lib/validation/schemas'

export const PATCH = route<{ id: string }, typeof helpMessageSchema>({ body: helpMessageSchema, limit: 30 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('edit_help_request', { p_request_id: requireUuid(params.id), p_message: body.message })),
)

export const DELETE = route<{ id: string }>({ limit: 30 }, async ({ params, supabase }) => {
  unwrap(await supabase.rpc('delete_help_request', { p_request_id: requireUuid(params.id) }))
  return { ok: true }
})
