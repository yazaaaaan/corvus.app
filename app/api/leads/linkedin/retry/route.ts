// POST /api/leads/linkedin/retry — after the 15-day break, give ticked people
// (up to 100) a second try from a different sending ID. Each goes through
// retry_linkedin_lead, which refuses the ID that already tried.  Tags: LEADS SEC-AUTHZ
import { route } from '@/lib/api/handler'
import { linkedinRetrySchema } from '@/lib/validation/schemas'

export const POST = route({ body: linkedinRetrySchema, limit: 30 }, async ({ body, supabase }) => {
  let moved = 0
  let failed = 0
  let reason = ''
  for (const id of new Set(body.ids)) {
    const { error } = await supabase.rpc('retry_linkedin_lead', { p_id: id, p_outreach_id: body.outreach_id })
    if (error) { failed += 1; reason = error.message ?? '' } else moved += 1
  }
  return { moved, failed, reason: reason.slice(0, 200) }
})
