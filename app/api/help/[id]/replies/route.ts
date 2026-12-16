// POST /api/help/:id/replies — reply in a help thread (participants + admins).
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { helpReplySchema } from '@/lib/validation/schemas'

export const POST = route<{ id: string }, typeof helpReplySchema>({ body: helpReplySchema, limit: 30 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('reply_to_help', { p_request_id: requireUuid(params.id), p_body: body.body })),
)
