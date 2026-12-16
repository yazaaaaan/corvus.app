// POST /api/leads/linkedin/niches — admins and reviewers add a Scout niche
// (e.g. Fintech, AI).  Tags: LEADS SEC-AUTHZ SEC-INPUT
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { linkedinNicheSchema } from '@/lib/validation/schemas'

export const POST = route({ body: linkedinNicheSchema, limit: 30 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin', 'reviewer'])
  return unwrap(await supabase.rpc('add_linkedin_niche', { p_organization_id: ctx.organization.id, p_name: body.name }))
})
