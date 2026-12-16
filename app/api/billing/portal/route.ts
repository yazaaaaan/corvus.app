// POST /api/billing/portal — admin: a link to the payment provider's page for
// updating the card, downloading invoices or cancelling.  Tags: BILLING SEC-AUTHZ
import { route } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { ApiError } from '@/lib/api/errors'
import { BillingError, portalLink } from '@/lib/billing/dodo'
import { createAdminClient } from '@/lib/supabase/admin'
import { appOrigin } from '@/lib/server-env'

export const POST = route({ limit: 10 }, async () => {
  const ctx = await apiContext(['admin'])
  const { data: customer } = await createAdminClient().rpc('billing_customer', { p_organization_id: ctx.organization.id })
  if (typeof customer !== 'string' || !customer) throw new ApiError(404, 'not_found', 'There’s no paid plan to manage yet.')
  try {
    return { url: await portalLink(customer, `${appOrigin()}/settings#billing`) }
  } catch (e) {
    if (e instanceof BillingError) throw new ApiError(502, 'server_error', e.message)
    throw e
  }
})
