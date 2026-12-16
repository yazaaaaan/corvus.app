// POST /api/leads/linkedin/steps — mark up to 100 ticked people as requested or
// accepted at once. Each goes through set_linkedin_step (same checks as one at
// a time); returns which ones moved so the browser can have Scout write
// first DMs for the accepted.  Tags: LEADS SEC-AUTHZ
import { route } from '@/lib/api/handler'
import { linkedinBulkStepSchema } from '@/lib/validation/schemas'

export const POST = route({ body: linkedinBulkStepSchema, limit: 30 }, async ({ body, supabase }) => {
  const moved: string[] = []
  let failed = 0
  for (const id of new Set(body.ids)) {
    const { error } = await supabase.rpc('set_linkedin_step', { p_id: id, p_step: body.step })
    if (error) failed += 1
    else moved.push(id)
  }
  return { moved, failed }
})
