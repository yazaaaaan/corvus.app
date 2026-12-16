// POST /api/outreach/ids/:id/status — admin pauses, bans, retires or reactivates an ID.
// Tags: OUTREACH SEC-AUTHZ (checked in set_outreach_status)
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { outreachStatusSchema } from '@/lib/validation/schemas'

export const POST = route<{ id: string }, typeof outreachStatusSchema>({ body: outreachStatusSchema, limit: 60 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('set_outreach_status', { p_id: requireUuid(params.id), p_status: body.status })))
