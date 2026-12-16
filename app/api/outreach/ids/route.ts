// POST /api/outreach/ids — admin adds (id null) or edits a LinkedIn outreach ID.
// Tags: OUTREACH SEC-AUTHZ (checked in save_outreach_id)
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { outreachIdSchema } from '@/lib/validation/schemas'

export const POST = route({ body: outreachIdSchema, limit: 60 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  return unwrap(await supabase.rpc('save_outreach_id', {
    p_organization_id: ctx.organization.id, p_id: body.id, p_person: body.person, p_profile_url: body.profile_url,
    p_login_email: body.login_email, p_password_location: body.password_location, p_market: body.market, p_niche: body.niche,
    p_saved_search: body.saved_search, p_daily_target: body.daily_target, p_notes: body.notes,
  }))
})
