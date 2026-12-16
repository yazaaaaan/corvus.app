// GET /api/reports/:date/export — CSV of the report (snapshot if closed). Admin only.
// Tags: FR-016 SEC-INPUT
import { NextResponse } from 'next/server'
import { route } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { requireDate } from '@/lib/api/params'
import { loadReport } from '@/lib/reports/load'
import { toCsv } from '@/lib/reports/csv'

export const GET = route<{ date: string }>({ limit: 20 }, async ({ params, supabase }) => {
  const ctx = await apiContext(['admin'])
  const date = requireDate(params.date)
  const r = await loadReport(supabase, ctx.organization.id, date)
  const csv = toCsv(
    ['report_date', 'mode', 'task_id', 'title', 'owner', 'priority', 'status', 'due_at', 'submitted_at', 'approved_at', 'overdue', 'approved_on_time', 'carry_forward_date'],
    r.rows.map((x) => [date, r.mode, x.task_id, x.title, x.assignee_name ?? '', x.priority, x.status, x.due_at ?? '', x.submitted_at ?? '', x.approved_at ?? '', x.was_overdue, x.approved_on_time ?? '', x.carry_forward_date ?? '']),
  )
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="report-${date}${r.mode === 'snapshot' ? `-v${r.report!.version}` : '-live'}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
})
