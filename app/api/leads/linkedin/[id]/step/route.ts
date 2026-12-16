// POST /api/leads/linkedin/:id/step — request sent, accepted, interested, skip,
// restore and their undos. The database allows only the next or previous step
// and moves the Outreach numbers.  Tags: LEADS SEC-AUTHZ
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { linkedinStepSchema } from '@/lib/validation/schemas'

export const POST = route<{ id: string }, typeof linkedinStepSchema>({ body: linkedinStepSchema, limit: 240 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('set_linkedin_step', { p_id: requireUuid(params.id), p_step: body.step })))
