// POST /api/leads/linkedin/:id/send — record the DM someone just sent on
// LinkedIn (the text actually sent, after any edits). DELETE undoes the last
// one recorded by mistake (it becomes the draft again).  Tags: LEADS SEC-AUTHZ SEC-INPUT
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { linkedinSendSchema } from '@/lib/validation/schemas'

export const POST = route<{ id: string }, typeof linkedinSendSchema>({ body: linkedinSendSchema, limit: 240 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('send_linkedin_message', { p_id: requireUuid(params.id), p_body: body.body })))

export const DELETE = route<{ id: string }>({ limit: 60 }, async ({ params, supabase }) =>
  unwrap(await supabase.rpc('unsend_linkedin_message', { p_id: requireUuid(params.id) })))
