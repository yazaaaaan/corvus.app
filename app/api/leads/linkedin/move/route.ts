// POST /api/leads/linkedin/move — move ticked prospects (up to 100) to a sending
// ID, or to none. Each goes through set_linkedin_sender, which only allows it
// before the connection request is sent.  Tags: LEADS SEC-AUTHZ
import { route } from '@/lib/api/handler'
import { linkedinMoveSchema } from '@/lib/validation/schemas'

export const POST = route({ body: linkedinMoveSchema, limit: 30 }, async ({ body, supabase }) => {
  let moved = 0
  let failed = 0
  let reason = ''
  for (const id of new Set(body.ids)) {
    const { error } = await supabase.rpc('set_linkedin_sender', { p_id: id, p_outreach_id: body.outreach_id })
    if (error) { failed += 1; reason = error.message ?? '' } else moved += 1
  }
  return { moved, failed, reason: reason.slice(0, 200) }
})
