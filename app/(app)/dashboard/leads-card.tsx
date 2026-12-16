// Dashboard summary of Yung's email today: sent / replies / interested, what
// is waiting on a human, and how fresh the data is. Hidden until Yung has
// synced at least once.  Tags: LEADS
import Link from 'next/link'
import { loadPendingOutbox, loadSyncState, todayNumbers } from '@/lib/leads/load'
import { loadMeetingsBetween } from '@/lib/meetings/load'
import { syncHealth } from '@/lib/leads/metrics'

export async function LeadsCard({ orgId, timeZone }: { orgId: string; timeZone: string }) {
  const state = await loadSyncState(orgId)
  if (!state) return null
  const [t, pending, meetings] = await Promise.all([
    todayNumbers(orgId, timeZone), loadPendingOutbox(orgId),
    loadMeetingsBetween(orgId, new Date().toISOString(), new Date(Date.now() + 366 * 86400_000).toISOString()),
  ])
  const upcoming = meetings.filter((m) => m.status === 'booked').length
  const h = syncHealth(state.last_push_at, Date.now())
  return (
    <section aria-labelledby="leads-h" className="mt-6">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 id="leads-h" className="h2">Yung email today</h2>
        <Link href="/leads" className="link text-sm">Open leads →</Link>
      </div>
      <div className="card space-y-3">
        <div className="grid grid-cols-3 gap-3">
          {([['Sent', t.sent], ['Replies', t.replies], ['Interested', t.interested]] as const).map(([label, n]) => (
            <div key={label}>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">{label}</p>
              <p className={`mt-1 text-2xl font-semibold tabular-nums ${label === 'Interested' && n > 0 ? 'text-success' : ''}`}>{n}</p>
            </div>
          ))}
        </div>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-sm">
          {pending.length > 0
            ? <Link href="/leads/approvals" className="link">{pending.length} {pending.length === 1 ? 'draft' : 'drafts'} to approve →</Link>
            : <span className="text-ink-soft">No drafts waiting</span>}
          {upcoming > 0 && <Link href="/meetings/upcoming" className="link">{upcoming} upcoming {upcoming === 1 ? 'meeting' : 'meetings'} →</Link>}
          <span className={h.tone === 'success' ? 'text-ink-soft' : h.tone === 'warn' ? 'text-warn' : 'text-danger'}>{h.label}</span>
        </p>
      </div>
    </section>
  )
}
