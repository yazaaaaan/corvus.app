// Outreach home: today's requests vs target, IDs logged, funnel, what needs
// attention and the numbers per ID.  Tags: OUTREACH
import Link from 'next/link'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { addDays } from '@/lib/dates'
import { lastLogged, loadIds, loadLogs, pickDate } from '@/lib/outreach/load'
import { buildAlerts, dayData, fmtDay, fmtPct, rate, sumLogs } from '@/lib/outreach/metrics'
import { EmptyState } from '@/components/ui/states'
import { Bar, DateBar } from './ui'

export const metadata: Metadata = { title: 'Outreach tracker' }

export default async function OutreachHome({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const ctx = await requireContext()
  const org = ctx.organization.id
  const { date, today } = pickDate((await searchParams).date, ctx.organization.timezone)
  const [ids, logs, last] = await Promise.all([loadIds(org), loadLogs(org, addDays(date, -7), date), lastLogged(org, date)])

  if (!ids.length) {
    return (
      <EmptyState title="No outreach IDs yet." action={ctx.role === 'admin' ? { href: '/outreach/ids', label: 'Add the first ID' } : undefined}>
        {ctx.role === 'admin' ? 'Add your LinkedIn IDs, then the team logs their numbers each day.' : 'An admin adds the LinkedIn IDs; then you log their numbers here.'}
      </EmptyState>
    )
  }

  const d = dayData(ids, logs, date)
  const t = d.tot
  // Compare with the most recent earlier day that has logs, once everyone is in.
  let prev: string | null = null
  for (let k = 1; k <= 7; k++) { const p = addDays(date, -k); if (logs.some((l) => l.log_date === p)) { prev = p; break } }
  const allIn = d.logged === d.live.length
  const diff = prev && allIn ? t.sent - sumLogs(logs.filter((l) => l.log_date === prev)).sent : null
  const sentPct = d.target ? Math.min(100, Math.round((t.sent / d.target) * 100)) : 0
  const alerts = buildAlerts(ids, logs, date, last)
  const steps = [['sent', 'Requests'], ['accepted', 'Accepted'], ['messages', 'Messages'], ['replies', 'Replies'], ['positive', 'Positive']] as const
  const max = Math.max(1, ...steps.map(([k]) => t[k]))
  const conv: Partial<Record<string, number | null>> = { accepted: rate(t.accepted, t.sent), replies: rate(t.replies, t.messages), positive: rate(t.positive, t.replies) }
  const logHref = (id: string) => `/outreach/log?${new URLSearchParams({ date, f: 'all', open: id })}`

  return (
    <>
      <DateBar base="/outreach" date={date} today={today} />

      <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
        <section className="card">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Requests sent</h2>
            {diff != null && prev && <span className={`text-xs font-semibold ${diff >= 0 ? 'text-success' : 'text-danger'}`}>{diff >= 0 ? '+' : ''}{diff} vs {fmtDay(prev).split(' ')[0]}</span>}
          </div>
          <p className="my-3 text-4xl font-semibold tabular-nums">{t.sent}<span className="text-lg font-medium text-ink-soft"> / {d.target}</span></p>
          <Bar value={sentPct} />
          <p className="muted mt-2">{sentPct}% of daily target</p>
        </section>
        <section className="card">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-soft">IDs sending</h2>
          <p className="my-3 text-4xl font-semibold tabular-nums">{d.sending}<span className="text-lg font-medium text-ink-soft"> / {d.live.length}</span></p>
          <Bar value={d.live.length ? (d.sending / d.live.length) * 100 : 0} />
          {allIn
            ? <p className="muted mt-2">Everyone is in</p>
            : <Link href={`/outreach/log?date=${date}`} className="link mt-2 inline-block text-sm">Log {d.live.length - d.logged} remaining →</Link>}
        </section>
      </div>

      <h2 className="h2 mt-6 mb-2">Funnel</h2>
      <section className="card space-y-2">
        {steps.map(([k, label]) => (
          <div key={k} className="grid grid-cols-[5.5rem_1fr_2.75rem] items-center gap-3">
            <span className="text-sm text-ink-soft">{label}</span>
            <div className="relative h-6 rounded-md bg-canvas">
              <div className={`h-full min-w-1 rounded-md ${k === 'positive' ? 'bg-brand' : 'bg-brand/30'}`} style={{ width: `${(t[k] / max) * 100}%` }} />
              {conv[k] != null && <span className="absolute top-1/2 right-2 -translate-y-1/2 text-xs text-ink-soft tabular-nums">{fmtPct(conv[k])}</span>}
            </div>
            <span className="text-right font-semibold tabular-nums">{t[k]}</span>
          </div>
        ))}
        <p className="flex gap-5 border-t border-line pt-3 text-sm text-ink-soft">
          <span>Follow-ups <b className="ml-1 text-ink tabular-nums">{t.followups}</b></span>
          <span>Comments <b className="ml-1 text-ink tabular-nums">{t.comments}</b></span>
        </p>
      </section>

      {alerts.length > 0 && (
        <>
          <h2 className="h2 mt-6 mb-2">Needs attention</h2>
          <ul className="space-y-1.5">
            {alerts.map((a, k) => (
              <li key={k} className={`rounded-lg border-l-4 bg-surface px-3 py-2.5 text-sm ${a.tone === 'danger' ? 'border-danger' : 'border-warn'}`}>
                <b>{a.person}</b> {a.text}
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="mt-6 mb-2 flex items-baseline justify-between">
        <h2 className="h2">By ID</h2>
        <span className="hint">Tap an ID to log</span>
      </div>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr><th scope="col">ID</th><th scope="col">Sent</th><th scope="col" className="text-center">Acc</th><th scope="col" className="text-center">Rep</th><th scope="col" className="text-center">Pos</th></tr>
          </thead>
          <tbody>
            {d.rows.map((i) => {
              const l = d.by.get(i.id)
              return (
                <tr key={i.id}>
                  <td className="min-w-40">
                    <Link href={logHref(i.id)} className="link">{i.person}</Link>
                    {l ? l.notes && <span className="block text-xs text-ink-soft">{l.notes}</span> : <span className="block text-xs text-warn">not logged</span>}
                  </td>
                  {l ? (
                    <>
                      <td className="min-w-24"><span className="font-semibold tabular-nums">{l.sent}</span><span className="text-ink-soft">/{i.daily_target}</span><Bar className="mt-1" value={i.daily_target ? (l.sent / i.daily_target) * 100 : 0} /></td>
                      <td className="text-center tabular-nums">{l.accepted}</td>
                      <td className="text-center tabular-nums">{l.replies}</td>
                      <td className={`text-center tabular-nums ${l.positive ? 'font-semibold text-success' : ''}`}>{l.positive}</td>
                    </>
                  ) : <><td className="text-ink-soft">—</td><td /><td /><td /></>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
