// POST /api/billing/checkout — admin: start a hosted checkout for a plan and
// return its URL. A company still in its free trial isn't charged until the
// trial ends. Tags: BILLING SEC-AUTHZ (admin re-checked in billing_checkout_started)
import { z } from 'zod'
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { ApiError } from '@/lib/api/errors'
import { BillingError, billingReady, createCheckout } from '@/lib/billing/dodo'
import { appOrigin } from '@/lib/server-env'

const schema = z.object({ plan: z.enum(['starter', 'agency']) }).strict()

export const POST = route<Record<string, never>, typeof schema>({ body: schema, limit: 10 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  if (!billingReady()) throw new ApiError(503, 'server_error', 'Payments aren’t switched on yet. Try again soon.')
  const { data: org } = await supabase.from('organizations').select('plan, trial_ends_at').eq('id', ctx.organization.id)
    .maybeSingle<{ plan: string; trial_ends_at: string | null }>()
  if (org?.plan === 'house' || org?.plan === 'comp') throw new ApiError(409, 'conflict', 'Your company doesn’t need a paid plan.')
  const trialLeft = org?.plan === 'trial' && org.trial_ends_at ? Math.ceil((new Date(org.trial_ends_at).getTime() - Date.now()) / 86400_000) : 0
  try {
    const c = await createCheckout({
      plan: body.plan, organizationId: ctx.organization.id, email: ctx.email, name: ctx.profile.full_name,
      trialDays: Math.max(0, trialLeft), returnUrl: `${appOrigin()}/settings?billing=done#billing`,
    })
    unwrap(await supabase.rpc('billing_checkout_started', { p_organization_id: ctx.organization.id, p_session_id: c.sessionId, p_email: ctx.email, p_plan: body.plan }))
    return { url: c.url }
  } catch (e) {
    if (e instanceof BillingError) throw new ApiError(502, 'server_error', e.message)
    throw e
  }
})
