// One reporting day: live preview (open) or frozen snapshot (closed), with
// close / reopen controls for admins.
// Tags: FR-011 FR-012 AC-09 AC-10 AC-11 RPT-TZ
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { getMembers, nameMap } from '@/lib/data/members'
import { loadReport } from '@/lib/reports/load'
import { addDays, dateInZone, formatDate, formatDateTime } from '@/lib/dates'
import { isoDate } from '@/lib/validation/schemas'
import type { ReportRow, TaskStatus } from '@/lib/types'
import { MetricsGrid } from '@/components/reports/metrics-grid'
import { ReportDateJump } from '@/components/reports/date-jump'
import { StatusBadge, OverdueBadge } from '@/components/ui/status-badge'
import { Notice, PageHeader } from '@/components/ui/states'
import { CloseReportForm, ReopenReport } from './controls'
import { Linkify } from '@/components/ui/linkify'

export const metadata: Metadata = { title: 'Daily report' }

const SECTIONS: { title: string; statuses: TaskStatus[] }[] = [
  { title: 'Approved', statuses: ['approved'] },
  { title: 'Submitted — awaiting review', statuses: ['submitted'] },
  { title: 'In progress', statuses: ['in_progress', 'changes_requested'] },
  { title: 'Assigned / not started', statuses: ['draft', 'assigned'] },
  { title: 'Cancelled', statuses: ['cancelled'] },
]

export default async function ReportPage({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params
  if (!isoDate.safeParse(date).success) notFound()
  const ctx = await requireContext(['admin', 'reviewer'])
  const supabase = await createClient()
  const tz = ctx.organization.timezone
  const [r, members] = await Promise.all([loadReport(supabase, ctx.organization.id, date), getMembers(ctx.organization.id)])
  const names = nameMap(members)
  const today = dateInZone(tz)
  const closed = r.mode === 'snapshot'
  const unfinished = r.rows.filter((x) => !['approved', 'cancelled'].includes(x.status))
  const tzForDisplay = r.report?.timezone ?? tz

  return (
    <>
      <PageHeader title={formatDate(date)} description={closed ? `Closed snapshot v${r.report!.version} · reporting timezone ${tzForDisplay}` : `Live view as of ${formatDateTime(r.as_of, tz)} · ${tz}`}>
        <ReportDateJump key={date} value={date} max={addDays(today, 30)} />
        <Link href={`/reports/${addDays(date, -1)}`} className="btn-ghost">← Prev</Link>
        {date < today && <Link href={`/reports/${addDays(date, 1)}`} className="btn-ghost">Next →</Link>}
        {ctx.role === 'admin' && <a href={`/api/reports/${date}/export`} className="btn-secondary">Export CSV</a>}
      </PageHeader>

      {closed ? (
        <div className="mb-4">
          <Notice tone="success">
            Closed {formatDateTime(r.report!.closed_at, tzForDisplay)} by {names.get(r.report!.closed_by ?? '') ?? 'admin'}. This snapshot does not change when tasks change later.
          </Notice>
        </div>
      ) : r.report && r.report.version > 0 ? (
        <div className="mb-4"><Notice tone="warn">This day was reopened. The previously closed snapshot (v{r.report.version}) is kept in the audit history; closing again creates v{r.report.version + 1}.</Notice></div>
      ) : null}

      <MetricsGrid m={r.metrics} />

      {r.report && (closed || r.report.summary || r.report.blockers) && (
        <section className="card mt-6 grid gap-4 sm:grid-cols-3" aria-label="Notes">
          <Block label="Summary" text={r.report.summary} />
          <Block label="Blockers / reasons for delay" text={r.report.blockers} />
          <Block label="Founder notes" text={r.report.notes} />
        </section>
      )}

      <div className="mt-6 space-y-6">
        {SECTIONS.map((s) => {
          const rows = r.rows.filter((x) => s.statuses.includes(x.status))
          if (!rows.length) return null
          return <RowTable key={s.title} title={s.title} rows={rows} tz={tzForDisplay} names={names} />
        })}
        {!r.rows.length && <Notice>No tasks were planned for this date.</Notice>}
        {closed && r.rows.some((x) => x.carry_forward_date) && (
          <section aria-labelledby="cf-h">
            <h2 id="cf-h" className="h2 mb-2">Carried forward</h2>
            <ul className="card text-sm">
              {r.rows.filter((x) => x.carry_forward_date).map((x) => (
                <li key={x.task_id}><Link className="link" href={`/tasks/${x.task_id}`}>{x.title}</Link> → {x.carry_forward_date}</li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {ctx.role === 'admin' && (
        <div className="mt-8">
          {closed ? (
            <ReopenReport date={date} />
          ) : date <= today ? (
            <CloseReportForm
              date={date}
              defaultCarryDate={addDays(date, 1)}
              unfinished={unfinished.map((u) => ({ task_id: u.task_id, title: u.title, status: u.status, owner: u.assignee_name ?? 'Unassigned' }))}
            />
          ) : (
            <Notice>Future days can be planned but not closed.</Notice>
          )}
        </div>
      )}
    </>
  )
}

function Block({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-soft">{label}</h3>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{text ? <Linkify text={text} /> : '—'}</p>
    </div>
  )
}

function RowTable({ title, rows, tz, names }: { title: string; rows: ReportRow[]; tz: string; names: Map<string, string> }) {
  return (
    <section aria-label={title}>
      <h2 className="h2 mb-2">{title} <span className="muted">({rows.length})</span></h2>
      <ul className="card divide-y divide-line p-0 md:hidden">
        {rows.map((x) => (
          <li key={x.task_id} className="p-3">
            <Link className="link block" href={`/tasks/${x.task_id}`}>{x.title}</Link>
            <div className="mt-1.5 flex flex-wrap gap-1.5"><StatusBadge status={x.status} />{x.was_overdue && <OverdueBadge />}</div>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
              <dt className="text-ink-soft">Owner</dt><dd>{x.assignee_name ?? names.get(x.assignee_id ?? '') ?? '—'}</dd>
              <dt className="text-ink-soft">Deadline</dt><dd>{formatDateTime(x.due_at, tz)}</dd>
              <dt className="text-ink-soft">Submitted</dt><dd>{formatDateTime(x.submitted_at, tz)}</dd>
              <dt className="text-ink-soft">Approved</dt>
              <dd>
                {formatDateTime(x.approved_at, tz)}
                {x.approved_on_time === true && <span className="text-xs text-success"> · on time</span>}
                {x.approved_on_time === false && <span className="text-xs text-warn"> · after deadline</span>}
              </dd>
            </dl>
          </li>
        ))}
      </ul>
      <div className="card hidden overflow-x-auto p-0 md:block">
        <table className="table">
          <thead><tr><th scope="col">Task</th><th scope="col">Owner</th><th scope="col">Status at {rows[0] && 'carry_forward_date' in rows[0] ? 'close' : 'now'}</th><th scope="col">Deadline</th><th scope="col">Submitted</th><th scope="col">Approved</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.task_id}>
                <td><Link className="link" href={`/tasks/${x.task_id}`}>{x.title}</Link></td>
                <td>{x.assignee_name ?? names.get(x.assignee_id ?? '') ?? '—'}</td>
                <td><div className="flex flex-wrap gap-1"><StatusBadge status={x.status} />{x.was_overdue && <OverdueBadge />}</div></td>
                <td className="whitespace-nowrap">{formatDateTime(x.due_at, tz)}</td>
                <td className="whitespace-nowrap">{formatDateTime(x.submitted_at, tz)}</td>
                <td className="whitespace-nowrap">
                  {formatDateTime(x.approved_at, tz)}
                  {x.approved_on_time === true && <span className="text-xs text-success"> · on time</span>}
                  {x.approved_on_time === false && <span className="text-xs text-warn"> · after deadline</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
