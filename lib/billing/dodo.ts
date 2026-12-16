// Dodo Payments (merchant of record): checkout, the customer portal, and
// webhook signatures. Card details never touch this app; Dodo's hosted
// checkout takes payment and reports back by signed webhook.
// Tags: BILLING SEC-SECRETS SEC-INPUT
import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { serverEnv } from '@/lib/server-env'

export type PaidPlan = 'starter' | 'agency'

export const PLANS: Record<PaidPlan, { name: string; price: string; people: number; ai: number; content: boolean }> = {
  starter: { name: 'Starter', price: '$29', people: 5, ai: 500, content: false },
  agency: { name: 'Agency', price: '$79', people: 20, ai: 2000, content: true },
}

export class BillingError extends Error {}

const base = () => (serverEnv().DODO_MODE === 'live' ? 'https://live.dodopayments.com' : 'https://test.dodopayments.com')

export function billingReady() {
  const e = serverEnv()
  return Boolean(e.DODO_API_KEY && e.DODO_WEBHOOK_SECRET && e.DODO_PRODUCT_STARTER && e.DODO_PRODUCT_AGENCY)
}

export function productFor(plan: PaidPlan) {
  const e = serverEnv()
  return plan === 'starter' ? e.DODO_PRODUCT_STARTER : e.DODO_PRODUCT_AGENCY
}

/** Which of our plans a Dodo product is (null for anything else). */
export function planForProduct(productId: unknown): PaidPlan | null {
  const e = serverEnv()
  if (typeof productId !== 'string') return null
  if (productId === e.DODO_PRODUCT_STARTER) return 'starter'
  if (productId === e.DODO_PRODUCT_AGENCY) return 'agency'
  return null
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  const key = serverEnv().DODO_API_KEY
  if (!key) throw new BillingError('Billing isn’t set up yet.')
  const res = await fetch(`${base()}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  })
  const text = await res.text()
  if (!res.ok) {
    // Never log the key; the status and Dodo's short message are enough.
    console.error('[billing] Dodo', path.split('?')[0], res.status, text.slice(0, 300))
    throw new BillingError(res.status === 401 ? 'The payment provider rejected our API key.' : 'The payment provider couldn’t start this right now. Try again in a minute.')
  }
  return (text ? JSON.parse(text) : {}) as T
}

/** A hosted checkout for a plan. `trialDays` lets a company in its app trial pay only when that ends. */
export async function createCheckout(args: { plan: PaidPlan; organizationId: string; email: string; name: string; trialDays: number; returnUrl: string }) {
  const productId = productFor(args.plan)
  if (!productId) throw new BillingError('Billing isn’t set up yet.')
  const r = await call<{ checkout_url?: string | null; session_id?: string }>('/checkouts', {
    method: 'POST',
    body: JSON.stringify({
      product_cart: [{ product_id: productId, quantity: 1 }],
      customer: { email: args.email, name: args.name || args.email },
      subscription_data: { trial_period_days: Math.max(0, Math.min(10000, Math.floor(args.trialDays))) },
      metadata: { organization_id: args.organizationId, plan: args.plan },
      return_url: args.returnUrl,
    }),
  })
  if (!r.checkout_url || !r.session_id) throw new BillingError('The payment provider didn’t return a checkout page. Try again.')
  return { url: r.checkout_url, sessionId: r.session_id }
}

/** The provider's page where a customer updates their card, sees invoices or cancels. */
export async function portalLink(customerId: string, returnUrl: string) {
  const q = new URLSearchParams({ return_url: returnUrl })
  const r = await call<{ link?: string }>(`/customers/${encodeURIComponent(customerId)}/customer-portal/session?${q}`, { method: 'POST' })
  if (!r.link) throw new BillingError('The payment provider didn’t return a billing page. Try again.')
  return r.link
}

/**
 * Standard Webhooks signature check (what Dodo uses): HMAC-SHA256 of
 * "{webhook-id}.{webhook-timestamp}.{raw body}" with the base64 secret after
 * "whsec_", compared in constant time against each "v1,<sig>" in the header.
 * Rejects timestamps more than 5 minutes off.
 */
export function verifyWebhook(headers: { id: string | null; timestamp: string | null; signature: string | null }, body: string, secret: string, now = Date.now()): boolean {
  const { id, timestamp, signature } = headers
  if (!id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64')
  if (key.length === 0) return false
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest()
  return signature.split(' ').some((part) => {
    const [version, sig] = part.split(',', 2)
    if (version !== 'v1' || !sig) return false
    const given = Buffer.from(sig, 'base64')
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
}
