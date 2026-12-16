// PATCH /api/platform/companies/:id — platform admins: turn a company's AI on
// or off, set its monthly AI actions, or set its plan (checked again in the database).
// Tags: SEC-AUTHZ
import { z } from 'zod'
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

const schema = z.union([
  z.object({ ai_enabled: z.boolean() }).strict(),
  z.object({ ai_monthly_limit: z.number().int().min(0).max(1_000_000).nullable() }).strict(),
  z.object({ plan: z.enum(['trial', 'starter', 'agency', 'comp', 'lapsed']), trial_days: z.number().int().min(1).max(365).nullable() }).strict(),
])

export const PATCH = route<{ id: string }, typeof schema>({ body: schema, limit: 30 }, async ({ params, body, supabase }) => {
  const id = requireUuid(params.id)
  if ('ai_enabled' in body) unwrap(await supabase.rpc('set_company_ai', { p_organization_id: id, p_enabled: body.ai_enabled }))
  else if ('plan' in body) unwrap(await supabase.rpc('set_company_plan', { p_organization_id: id, p_plan: body.plan, p_trial_days: body.trial_days }))
  else unwrap(await supabase.rpc('set_company_ai_limit', { p_organization_id: id, p_limit: body.ai_monthly_limit }))
  return { ok: true }
})
