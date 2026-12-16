// Report history + quick links.  Tags: FR-011
import Link from 'next/link'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { addDays, dateInZone, formatDate, formatDateTime } from '@/lib/dates'
import { summarize } from '@/lib/reports/metrics'
import type { DailyReport } from '@/lib/types'
import { EmptyState, PageHeader } from '@/components/ui/states'
import { ReportDateJump } from '@/components/reports/date-jump'

export const metadata: Metadata = { title: 'Reports' }

export default async function ReportsPage() {
  const ctx = await requireContext(['admin', 'reviewer'])
  const supabase = await createClient()
  const today = dateInZone(ctx.organization.timezone)
  const { data } = await supabase
    .from('daily_reports')
    .select('*')
    .eq('organization_id', ctx.organization.id)
    .order('report_date', { ascending: false })
    .limit(60)
    .returns<DailyReport[]>()

  return (
    <>
      <PageHeader title="Daily reports" description="Closing a day freezes a snapshot that later changes cannot rewrite.">
        <ReportDateJump max={addDays(today, 30)} />
        <Link href={`/reports/${today}`} className="btn-primary">Today</Link>
        <Link href={`/reports/${addDays(today, -1)}`} className="btn-secondary">Yesterday</Link>
      </PageHeader>
      {!data?.length ? (
        <EmptyState title="No reports yet." action={{ href: `/reports/${today}`, label: "Open today's report" }} />
      ) : (
        <>
        <ul className="card divide-y divide-line p-0 md:hidden">
          {data.map((r) => (
            <li key={r.id}>
              <Link href={`/reports/${r.report_date}`} className="flex min-h-12 items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="link block">{formatDate(r.report_date)}</span>
                  <span className="muted">{status(r)}</span>
                </span>
                {r.status === 'closed' && (
                  <span className="shrink-0 text-right text-sm tabular-nums">
                    {summarize(r.metrics).approvalCompletion.label} approved<span className="block text-ink-soft">{r.metrics.overdue} overdue</span>
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
        <div className="card hidden overflow-x-auto p-0 md:block">
          <table className="table">
            <thead><tr><th scope="col">Date</th><th scope="col">Status</th><th scope="col">Approved</th><th scope="col">Overdue</th><th scope="col">Closed</th></tr></thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id}>
                  <td><Link className="link" href={`/reports/${r.report_date}`}>{formatDate(r.report_date)}</Link></td>
                  <td>{status(r)}</td>
                  <td className="tabular-nums">{r.status === 'closed' ? summarize(r.metrics).approvalCompletion.label : '—'}</td>
                  <td className="tabular-nums">{r.status === 'closed' ? r.metrics.overdue : '—'}</td>
                  <td>{formatDateTime(r.closed_at, r.timezone)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </>
  )
}

function status(r: DailyReport) {
  return r.status === 'closed' ? `Closed · v${r.version}` : r.version > 0 ? `Reopened · v${r.version} kept` : 'Open'
}
