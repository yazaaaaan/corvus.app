// POST /api/leads/linkedin/paste/add — add the people picked from a pasted
// Sales Navigator page (at most 25). Each goes through save_linkedin_lead, so
// the role, link and duplicate checks are the same as adding one by hand.
// Returns the new ids so the browser can have Scout write their notes.
// Tags: LEADS SEC-AUTHZ
import { route } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { DEFAULT_PASTE_SIGNAL } from '@/lib/linkedin/paste'
import { linkedinPasteAddSchema } from '@/lib/validation/schemas'

export const POST = route({ body: linkedinPasteAddSchema, limit: 10 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin', 'reviewer'])
  const added: string[] = []
  let duplicates = 0
  let failed = 0
  // Added last-to-first so, newest first, the batch reads in Sales Navigator's order.
  for (const l of [...body.leads].reverse()) {
    const { data, error } = await supabase.rpc('save_linkedin_lead', {
      p_organization_id: ctx.organization.id, p_id: null, p_name: l.name, p_profile_url: l.profile_url,
      p_company: l.company, p_headline: l.title, p_about: '', p_recent_posts: '',
      p_buying_signal: l.signal || DEFAULT_PASTE_SIGNAL, p_outreach_id: body.outreach_id, p_notes: '', p_niche_id: body.niche_id,
    }).single<{ id: string }>()
    if (data) added.push(data.id)
    else if (error?.code === 'OT409') duplicates += 1
    else failed += 1
  }
  return { added, duplicates, failed }
})
