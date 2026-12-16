'use client'
// Settings → Billing: the plan, the trial, and buttons that open the payment
// provider's checkout or billing page.  Tags: BILLING
import { useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'

export type BillingStatus = {
  plan: string; effective_plan: string; trial_ends_at: string | null; seats: number | null; seats_used: number
  ai_actions: number | null; content_audit: boolean; sub_status: string | null; next_billing_at: string | null
  cancel_at_period_end: boolean; has_customer: boolean
}

const PLANS = [
  { id: 'starter', name: 'Starter', price: '$29', people: 5, ai: 500, points: ['Tasks, reports, approvals, meetings', 'Scout for LinkedIn outreach', 'Up to 5 people'] },
  { id: 'agency', name: 'Agency', price: '$79', people: 20, ai: 2000, points: ['Everything in Starter', 'Content: posts, ideas, carousels, images', 'LinkedIn audits', 'Up to 20 people'] },
] as const

const PLAN_NAME: Record<string, string> = { trial: 'Free trial', starter: 'Starter', agency: 'Agency', comp: 'Complimentary', house: 'House', lapsed: 'Trial ended' }

export function Billing({ status, nextBilling, trialEnds, enabled, justPaid }: {
  status: BillingStatus; nextBilling: string | null; trialEnds: string | null; enabled: boolean; justPaid: boolean
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const eff = status.effective_plan

  async function go(path: string, body: Record<string, unknown> = {}, key: string) {
    setBusy(key)
    const res = await api<{ url: string }>(path, 'POST', body)
    if (!res.ok) { setBusy(null); return toast(res.message, 'error') }
    window.location.assign(res.data.url)
  }

  if (eff === 'house' || eff === 'comp') {
    return <p className="text-sm">{eff === 'house' ? 'Atmors runs on the house plan.' : 'Your company has complimentary access from Atmors, with Agency limits.'} Nothing to pay.</p>
  }

  const daysLeft = status.trial_ends_at ? Math.max(0, Math.ceil((new Date(status.trial_ends_at).getTime() - Date.now()) / 86400_000)) : 0
  const paid = eff === 'starter' || eff === 'agency'
  return (
    <div className="space-y-4 text-sm">
      {justPaid && !paid && <p className="tone-info rounded-lg border px-3 py-2">Thanks! Your payment is being confirmed; this page updates within a minute.</p>}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p><span className="font-semibold">{PLAN_NAME[eff] ?? eff}</span>
          {eff === 'trial' && <span className="text-ink-soft"> · {daysLeft} {daysLeft === 1 ? 'day' : 'days'} left (ends {trialEnds})</span>}
          {paid && nextBilling && <span className="text-ink-soft"> · {status.cancel_at_period_end ? `ends ${nextBilling}` : `renews ${nextBilling}`}</span>}
        </p>
        <p className="text-ink-soft tabular-nums">{status.seats_used}{status.seats !== null ? ` of ${status.seats}` : ''} people</p>
      </div>
      {eff === 'lapsed' && <p className="tone-warn rounded-lg border px-3 py-2">Your trial has ended. Your data is safe; choose a plan to switch AI and invites back on.</p>}
      {eff === 'trial' && !enabled && <p className="text-ink-soft">Choosing a plan now switches AI on straight away, without waiting for approval. You&apos;re only charged when the trial ends.</p>}
      {eff === 'trial' && enabled && <p className="text-ink-soft">Pick a plan any time; you&apos;re only charged when the trial ends.</p>}

      {!paid && (
        <div className="grid gap-3 sm:grid-cols-2">
          {PLANS.map((p) => (
            <div key={p.id} className="rounded-xl border border-line p-4">
              <p className="font-semibold">{p.name}</p>
              <p className="mt-1"><span className="text-2xl font-bold tracking-tight">{p.price}</span><span className="text-ink-soft"> / month</span></p>
              <ul className="mt-3 space-y-1 text-ink-soft">
                {p.points.map((x) => <li key={x}>{x}</li>)}
                <li>{p.ai.toLocaleString()} AI actions a month</li>
              </ul>
              <button type="button" className={`${p.id === 'agency' ? 'btn-primary' : 'btn-secondary'} mt-4 w-full`} disabled={busy !== null}
                onClick={() => go('/api/billing/checkout', { plan: p.id }, p.id)}>
                {busy === p.id ? 'Opening checkout…' : `Choose ${p.name}`}
              </button>
            </div>
          ))}
        </div>
      )}
      {(paid || status.has_customer) && (
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <button type="button" className="btn-secondary btn-sm" disabled={busy !== null} onClick={() => go('/api/billing/portal', {}, 'portal')}>
            {busy === 'portal' ? 'Opening…' : 'Manage billing'}
          </button>
          <span className="text-ink-soft">Change plan, update your card, download invoices or cancel.</span>
        </div>
      )}
      <p className="hint">Payments are handled by Dodo Payments, our merchant of record, which adds tax where it applies. Prices are in US dollars; checkout may show your local currency.</p>
    </div>
  )
}
