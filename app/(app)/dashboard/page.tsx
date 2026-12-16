// Founder dashboard: today's metrics (same definitions as reports), pending
// reviews, overdue items, today's outreach, team workload, quick-create.
// Tags: FR-009 FR-011 AC-08 AC-09 OUTREACH (PRD §8 Founder dashboard)
import Link from 'next/link'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { getMembers, nameMap } from '@/lib/data/members'
import { dateInZone, formatDate } from '@/lib/dates'
import { EMPTY_METRICS } from '@/lib/reports/metrics'
import type { ReportMetrics, Task } from '@/lib/types'
import { MetricsGrid } from '@/components/reports/metrics-grid'
import { TaskTable } from '@/components/tasks/task-table'
import { EmptyState, PageHeader } from '@/components/ui/states'
import { OutreachCard } from './outreach-card'
import { LeadsCard } from './leads-card'
import { SetupChecklist } from '@/components/onboarding/setup-checklist'

export const metadata: Metadata = { title: 'Dashboard' }

export default async function DashboardPage() {
  const ctx = await requireContext(['admin', 'reviewer'])
  const supabase = await createClient()
  const tz = ctx.organization.timezone
  const today = dateInZone(tz)
  const nowIso = new Date().toISOString()

  // Tasks of a closed day are archived, so they drop off the dashboard too.
  const [preview, { data: report }, { data: pending }, { data: overdue }, { data: open }, members] = await Promise.all([
    supabase.rpc('get_report_preview', { p_organization_id: ctx.organization.id, p_report_date: today }),
    supabase.from('daily_reports').select('status').eq('organization_id', ctx.organization.id).eq('report_date', today).maybeSingle(),
    supabase.from('tasks').select('*').eq('organization_id', ctx.organization.id).is('archived_at', null).eq('status', 'submitted').order('submitted_at').limit(20).returns<Task[]>(),
    supabase.from('tasks').select('*').eq('organization_id', ctx.organization.id).is('archived_at', null).in('status', ['assigned', 'in_progress', 'changes_requested']).lt('due_at', nowIso).order('due_at').limit(20).returns<Task[]>(),
    supabase.from('tasks').select('assignee_id,status').eq('organization_id', ctx.organization.id).is('archived_at', null).in('status', ['assigned', 'in_progress', 'submitted', 'changes_requested']).limit(1000).returns<Pick<Task, 'assignee_id' | 'status'>[]>(),
    getMembers(ctx.organization.id),
  ])
  const closed = report?.status === 'closed'
  const metrics = closed ? EMPTY_METRICS : (preview.data as { metrics?: ReportMetrics } | null)?.metrics ?? EMPTY_METRICS
  const names = nameMap(members)
  const workload = members
    .filter((m) => m.status === 'active')
    .map((m) => {
      const mine = (open ?? []).filter((t) => t.assignee_id === m.user_id)
      return { ...m, open: mine.length, review: mine.filter((t) => t.status === 'submitted').length }
    })
    .sort((a, b) => b.open - a.open)

  return (
    <>
      <PageHeader title="Today" description={`${formatDate(today)} · ${tz} · ${closed ? 'day closed' : 'updates live'}`}>
        {ctx.role === 'admin' && <Link href="/tasks/new" className="btn-primary">Quick create</Link>}
        <Link href={`/reports/${today}`} className="btn-secondary">Today&apos;s report</Link>
      </PageHeader>

      {ctx.role === 'admin' && <SetupChecklist organizationId={ctx.organization.id} aiEnabled={ctx.organization.ai_enabled} />}

      <MetricsGrid m={metrics} />

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="pending-h">
          <h2 id="pending-h" className="h2 mb-2">Pending review ({pending?.length ?? 0})</h2>
          {pending?.length ? <TaskTable tasks={pending} names={names} timeZone={tz} /> : <EmptyState title="Nothing waiting for review." />}
        </section>
        <section aria-labelledby="overdue-h">
          <h2 id="overdue-h" className="h2 mb-2">Overdue ({overdue?.length ?? 0})</h2>
          {overdue?.length ? <TaskTable tasks={overdue} names={names} timeZone={tz} /> : <EmptyState title="No overdue work." />}
        </section>
      </div>

      <div className="grid gap-x-6 lg:grid-cols-[1.6fr_1fr] lg:items-start [&>*:only-child]:col-span-full">
        <OutreachCard orgId={ctx.organization.id} today={today} />
        <LeadsCard orgId={ctx.organization.id} timeZone={tz} />
      </div>

      <section aria-labelledby="load-h" className="mt-6">
        <h2 id="load-h" className="h2 mb-2">Team workload</h2>
        <ul className="card divide-y divide-line p-0 md:hidden">
          {workload.map((w) => (
            <li key={w.user_id}>
              <Link href={`/tasks?assignee=${w.user_id}`} className="flex min-h-12 items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="link block truncate">{w.name}</span>
                  <span className="muted capitalize">{w.role}</span>
                </span>
                <span className="shrink-0 text-right text-sm tabular-nums">
                  {w.open} open<span className="block text-ink-soft">{w.review} in review</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <div className="card hidden overflow-x-auto p-0 md:block">
          <table className="table">
            <thead><tr><th scope="col">Member</th><th scope="col">Role</th><th scope="col">Open tasks</th><th scope="col">Awaiting review</th></tr></thead>
            <tbody>
              {workload.map((w) => (
                <tr key={w.user_id}>
                  <td><Link className="link" href={`/tasks?assignee=${w.user_id}`}>{w.name}</Link></td>
                  <td className="capitalize">{w.role}</td>
                  <td className="tabular-nums">{w.open}</td>
                  <td className="tabular-nums">{w.review}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}
