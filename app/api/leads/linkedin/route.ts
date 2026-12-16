// POST /api/leads/linkedin — admins and reviewers add a LinkedIn prospect (id
// null) or edit one's details. The database checks the role, the link and
// duplicates.  Tags: LEADS SEC-AUTHZ SEC-INPUT
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { linkedinLeadSchema } from '@/lib/validation/schemas'

export const POST = route({ body: linkedinLeadSchema, limit: 60 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin', 'reviewer'])
  return unwrap(await supabase.rpc('save_linkedin_lead', {
    p_organization_id: ctx.organization.id, p_id: body.id, p_name: body.name, p_profile_url: body.profile_url,
    p_company: body.company, p_headline: body.headline, p_about: body.about, p_recent_posts: body.recent_posts,
    p_buying_signal: body.buying_signal, p_outreach_id: body.outreach_id, p_notes: body.notes, p_niche_id: body.niche_id,
  }))
})
