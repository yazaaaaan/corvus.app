// POST /api/billing/webhook — public, called by Dodo Payments. Only requests
// with a valid Standard Webhooks signature are read. Subscription events set
// the company's plan (billing_apply, service role); a retried event
// (same webhook-id) changes nothing. Always answers fast: Dodo retries non-2xx.
// Tags: BILLING SEC-INPUT SEC-SECRETS
import { NextResponse, type NextRequest } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { serverEnv } from '@/lib/server-env'
import { planForProduct, verifyWebhook } from '@/lib/billing/dodo'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const str = (v: unknown, max = 200) => (typeof v === 'string' && v.length <= max ? v : null)
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(req: NextRequest) {
  const secret = serverEnv().DODO_WEBHOOK_SECRET
  if (!secret || !serverEnv().SUPABASE_SERVICE_ROLE_KEY) return json({ error: 'not configured' }, 503)
  // Refuse oversized bodies before reading them into memory (unauthenticated endpoint).
  if (Number(req.headers.get('content-length') ?? '0') > 256 * 1024) return json({ error: 'too large' }, 413)
  const body = await req.text()
  if (body.length > 256 * 1024) return json({ error: 'too large' }, 413)
  const headers = { id: req.headers.get('webhook-id'), timestamp: req.headers.get('webhook-timestamp'), signature: req.headers.get('webhook-signature') }
  if (!verifyWebhook(headers, body, secret)) return json({ error: 'bad signature' }, 401)

  let event: { type?: unknown; data?: Record<string, unknown> }
  try { event = JSON.parse(body) } catch { return json({ error: 'bad json' }, 400) }
  const type = str(event.type, 60) ?? ''
  if (!type.startsWith('subscription.')) return json({ ok: true, ignored: type })

  const d = event.data ?? {}
  const customer = (d.customer ?? {}) as Record<string, unknown>
  const metadata = (d.metadata ?? {}) as Record<string, unknown>
  const org = str(metadata.organization_id, 40)
  const next = str(d.next_billing_date, 40)
  const { data, error } = await createAdminClient().rpc('billing_apply', {
    p_webhook_id: headers.id,
    p_type: type,
    p_org: org && UUID.test(org) ? org : null,
    p_email: str(customer.email, 320),
    p_customer_id: str(customer.customer_id, 100),
    p_subscription_id: str(d.subscription_id, 100),
    p_plan: planForProduct(d.product_id),
    p_status: str(d.status, 30) ?? type.slice('subscription.'.length),
    p_next_billing_at: next && !Number.isNaN(Date.parse(next)) ? next : null,
    p_cancel_at_period_end: d.cancel_at_next_billing_date === true,
  })
  if (error) {
    console.error('[billing] apply failed', type, error.code, error.message)
    return json({ error: 'could not record' }, 500) // Dodo retries
  }
  if ((data as { unmatched?: boolean })?.unmatched) console.error('[billing] event matched no company', type, str(d.subscription_id, 100))
  return json({ ok: true })
}
