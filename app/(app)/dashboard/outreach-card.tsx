// Dashboard summary of today's outreach: requests vs target, IDs logged, the
// outcome numbers and what needs attention. Same numbers as the Outreach home;
// hidden until the team has outreach IDs.  Tags: OUTREACH
import Link from 'next/link'
import { addDays } from '@/lib/dates'
import { lastLogged, loadIds, loadLogs } from '@/lib/outreach/load'
import { buildAlerts, dayData } from '@/lib/outreach/metrics'
import { Bar } from '../outreach/ui'

const SHOWN_ALERTS = 3

export async function OutreachCard({ orgId, today }: { orgId: string; today: string }) {
  const [ids, logs, last] = await Promise.all([loadIds(orgId), loadLogs(orgId, addDays(today, -7), today), lastLogged(orgId, today)])
  if (!ids.length) return null

  const d = dayData(ids, logs, today)
  const t = d.tot
  const sentPct = d.target ? Math.min(100, Math.round((t.sent / d.target) * 100)) : 0
  const remaining = d.live.length - d.logged
  const alerts = buildAlerts(ids, logs, today, last)

  return (
    <section aria-labelledby="outreach-h" className="mt-6">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 id="outreach-h" className="h2">Outreach today</h2>
        <Link href="/outreach" className="link text-sm">Open tracker →</Link>
      </div>
      <div className="card space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Requests sent</p>
            <p className="my-1.5 text-2xl font-semibold tabular-nums">{t.sent}<span className="text-base font-medium text-ink-soft"> / {d.target}</span></p>
            <Bar value={sentPct} />
            <p className="muted mt-1.5">{sentPct}% of daily target</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">IDs sending</p>
            <p className="my-1.5 text-2xl font-semibold tabular-nums">{d.sending}<span className="text-base font-medium text-ink-soft"> / {d.live.length}</span></p>
            <Bar value={d.live.length ? (d.sending / d.live.length) * 100 : 0} />
            {remaining > 0
              ? <Link href={`/outreach/log?date=${today}`} className="link mt-1.5 inline-block text-sm">{remaining} still to log →</Link>
              : <p className="muted mt-1.5">Everyone is in</p>}
          </div>
        </div>
        <p className="flex flex-wrap gap-x-5 gap-y-1 border-t border-line pt-3 text-sm text-ink-soft">
          <span>Accepted <b className="ml-1 text-ink tabular-nums">{t.accepted}</b></span>
          <span>Replies <b className="ml-1 text-ink tabular-nums">{t.replies}</b></span>
          <span>Positive <b className={`ml-1 tabular-nums ${t.positive ? 'text-success' : 'text-ink'}`}>{t.positive}</b></span>
        </p>
        {alerts.length > 0 && (
          <div className="border-t border-line pt-3">
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">Needs attention ({alerts.length})</p>
            <ul className="space-y-1.5">
              {alerts.slice(0, SHOWN_ALERTS).map((a, k) => (
                <li key={k} className={`rounded-lg border-l-4 bg-canvas px-3 py-2 text-sm ${a.tone === 'danger' ? 'border-danger' : 'border-warn'}`}>
                  <b>{a.person}</b> {a.text}
                </li>
              ))}
            </ul>
            {alerts.length > SHOWN_ALERTS && <Link href="/outreach" className="link mt-1.5 inline-block text-sm">{alerts.length - SHOWN_ALERTS} more on the tracker →</Link>}
          </div>
        )}
      </div>
    </section>
  )
}
