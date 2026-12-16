// POST /api/help/:id/status — mark solved / reopen.
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { helpStatusSchema } from '@/lib/validation/schemas'

export const POST = route<{ id: string }, typeof helpStatusSchema>({ body: helpStatusSchema, limit: 30 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('set_help_status', { p_request_id: requireUuid(params.id), p_solved: body.solved })),
)
