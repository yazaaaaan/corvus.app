// POST /api/meetings/:id/outcome — admin/reviewer marks a past meeting held or no-show.
// Tags: MEETINGS SEC-AUTHZ (checked in set_meeting_outcome)
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { meetingOutcomeSchema } from '@/lib/validation/schemas'

export const POST = route<{ id: string }, typeof meetingOutcomeSchema>({ body: meetingOutcomeSchema, limit: 60 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('set_meeting_outcome', { p_id: requireUuid(params.id), p_outcome: body.outcome })))
