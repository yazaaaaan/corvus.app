// Leads overview: Yung's funnel and what is waiting on a human.  Tags: LEADS
import Link from 'next/link'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { loadConversations, loadPendingOutbox, loadSyncState, todayNumbers } from '@/lib/leads/load'
import { meetingsByProspect } from '@/lib/meetings/load'
import { funnel, isHot } from '@/lib/leads/metrics'
import { EmptyState } from '@/components/ui/states'

export const metadata: Metadata = { title: 'Leads' }

export default async function LeadsOverview() {
  const ctx = await requireContext(['admin', 'reviewer'])
  const org = ctx.organization.id
  const [state, pending, convos, today, meetings] = await Promise.all([
    loadSyncState(org), loadPendingOutbox(org), loadConversations(org, 200), todayNumbers(org, ctx.organization.timezone), meetingsByProspect(org),
  ])

  if (!state) {
    return (
      <EmptyState title="Yung hasn't synced yet." action={ctx.role === 'admin' ? { href: '/settings#yung', label: 'Set up Yung sync' } : undefined}>
        {ctx.role === 'admin'
          ? 'Create a sync key in Settings, then run the sync script on the laptop where Yung runs.'
          : 'An admin connects Yung; then its leads, drafts and replies show here.'}
      </EmptyState>
    )
  }

  const steps = [...funnel(state.stats), { k: 'meetings', label: 'Meetings (Yung)', n: meetings.size }]
  const max = Math.max(1, ...steps.map((s) => s.n))
  const drafts = pending.filter((o) => o.kind !== 'reply').length
  const replyDrafts = pending.filter((o) => o.kind === 'reply').length
  // Hot conversations still without a booked meeting.
  const hot = convos.filter((c) => isHot(c) && !meetings.has(c.prospect_yung_id)).length

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        {[['Sent today', today.sent], ['Replies today', today.replies], ['Interested today', today.interested]].map(([label, n]) => (
          <section key={label} className="card">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-soft">{label}</h2>
            <p className={`mt-2 text-3xl font-semibold tabular-nums ${label === 'Interested today' && Number(n) > 0 ? 'text-success' : ''}`}>{n}</p>
          </section>
        ))}
      </div>

      <h2 className="h2 mt-6 mb-2">Waiting on you</h2>
      {drafts + replyDrafts + hot === 0
        ? <EmptyState title="Nothing waiting. Yung is on it." />
        : (
          <ul className="space-y-1.5">
            {drafts > 0 && (
              <li className="rounded-lg border-l-4 border-warn bg-surface px-3 py-2.5 text-sm">
                <Link href="/leads/approvals" className="link font-medium">{drafts} cold {drafts === 1 ? 'email' : 'emails'} to approve →</Link>
              </li>
            )}
            {replyDrafts > 0 && (
              <li className="rounded-lg border-l-4 border-warn bg-surface px-3 py-2.5 text-sm">
                <Link href="/leads/approvals" className="link font-medium">{replyDrafts} drafted {replyDrafts === 1 ? 'reply' : 'replies'} to approve →</Link>
              </li>
            )}
            {hot > 0 && (
              <li className="rounded-lg border-l-4 border-danger bg-surface px-3 py-2.5 text-sm">
                <Link href="/leads/conversations" className="link font-medium">{hot} {hot === 1 ? 'conversation needs' : 'conversations need'} attention (interested, escalated or closing) →</Link>
              </li>
            )}
          </ul>
        )}

      <h2 className="h2 mt-6 mb-2">Funnel</h2>
      <section className="card space-y-2">
        {steps.map((s, i) => (
          <div key={s.k} className="grid grid-cols-[8.5rem_1fr_3rem] items-center gap-3">
            <span className="text-sm text-ink-soft">{s.label}</span>
            <div className="h-6 rounded-md bg-canvas">
              <div className={`h-full min-w-1 rounded-md ${i === steps.length - 1 ? 'bg-brand' : 'bg-brand/30'}`} style={{ width: `${(s.n / max) * 100}%` }} />
            </div>
            <span className="text-right font-semibold tabular-nums">{s.n}</span>
          </div>
        ))}
        <p className="muted border-t border-line pt-3">Yung only emails verified addresses, and only after an admin approves the draft.</p>
      </section>
    </>
  )
}
