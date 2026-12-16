// PATCH /api/settings/company — the company profile Scout, Content and Audit
// use: one-line description, what we sell (with proof) and the booking link (admin).
// Tags: LEADS SEC-AUTHZ (admin re-checked in save_company_profile)
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { companyProfileSchema } from '@/lib/validation/schemas'

export const PATCH = route({ body: companyProfileSchema, limit: 10, maxBytes: 32 * 1024 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  return unwrap(await supabase.rpc('save_company_profile', {
    p_organization_id: ctx.organization.id, p_tagline: body.tagline, p_knowledge: body.knowledge, p_booking_url: body.booking_url,
  }))
})
