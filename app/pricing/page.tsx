// Public pricing (also required by the payment provider's merchant review).  Tags: BILLING
import type { Metadata } from 'next'
import Link from 'next/link'
import { PublicShell } from '@/components/layout/public-shell'

export const metadata: Metadata = { title: 'Pricing', robots: { index: true, follow: true } }

const PLANS = [
  { name: 'Starter', price: '$29', who: 'For a founder and a small team getting their day in order.', points: ['Up to 5 people', 'Tasks, daily reports and approvals', 'Meetings from your Calendly', 'Scout: LinkedIn DMs and replies', '500 AI actions a month'] },
  { name: 'Agency', price: '$79', who: 'For agencies running outreach and content for clients.', points: ['Up to 20 people', 'Everything in Starter', 'Content: posts, ideas, carousels and images', 'LinkedIn profile and post audits', '2,000 AI actions a month'] },
]

export default function Pricing() {
  return (
    <PublicShell wide>
      <div className="max-w-2xl">
        <h1 className="text-[2.2rem] leading-[1.1] font-bold tracking-[-0.03em]">Simple monthly plans.</h1>
        <p className="muted mt-3 text-base">Every company starts with a 30-day free trial of everything, with no card needed. Pick a plan when you&apos;re ready; you&apos;re only charged once the trial ends.</p>
      </div>
      <div className="mt-10 grid gap-5 md:grid-cols-2">
        {PLANS.map((p) => (
          <section key={p.name} className="card flex flex-col p-6">
            <h2 className="text-lg font-semibold">{p.name}</h2>
            <p className="muted mt-1">{p.who}</p>
            <p className="mt-5"><span className="text-4xl font-bold tracking-tight">{p.price}</span><span className="text-ink-soft"> per month</span></p>
            <ul className="mt-5 flex-1 space-y-2 text-[15px]">
              {p.points.map((x) => (
                <li key={x} className="flex gap-2.5"><span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" />{x}</li>
              ))}
            </ul>
            <Link href="/signup" className={`${p.name === 'Agency' ? 'btn-primary' : 'btn-secondary'} mt-6`}>Start free trial</Link>
          </section>
        ))}
      </div>
      <div className="muted mt-10 max-w-2xl space-y-2">
        <p>An AI action is one AI request: a DM or reply drafted, a post written, an idea list, an audit step or an image. Requests that fail don&apos;t count. Need more? Add your own Gemini key in Settings and Scout, Content and Audit run on it with no limit from us.</p>
        <p>Prices are in US dollars, billed monthly, and you can cancel any time. Payments are processed by Dodo Payments, our merchant of record, which adds tax where it applies. See <Link className="link" href="/refunds">refunds and cancellation</Link>.</p>
      </div>
    </PublicShell>
  )
}
