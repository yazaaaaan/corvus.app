// Loads a daily report: the latest closed snapshot if closed, otherwise a live
// preview computed by the same DB function that will produce the snapshot.
// Tags: FR-011 AC-09 AC-10
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fromDbError } from '@/lib/api/errors'
import type { DailyReport, ReportMetrics, ReportRow } from '@/lib/types'

export type LoadedReport = {
  date: string
  report: DailyReport | null
  mode: 'snapshot' | 'live'
  rows: ReportRow[]
  metrics: ReportMetrics
  as_of: string
  previous_versions: number[]
}

export async function loadReport(supabase: SupabaseClient, orgId: string, date: string): Promise<LoadedReport> {
  const { data: report, error } = await supabase
    .from('daily_reports')
    .select('*')
    .eq('organization_id', orgId)
    .eq('report_date', date)
    .maybeSingle<DailyReport>()
  if (error) throw fromDbError(error)

  const previous = report ? Array.from({ length: report.version }, (_, i) => i + 1) : []

  if (report?.status === 'closed') {
    const { data: rows, error: e2 } = await supabase
      .from('daily_report_tasks')
      .select('task_id,title,assignee_id,assignee_name,priority,planned_date,due_at,status:end_of_day_status,submitted_at,approved_at,was_overdue,approved_on_time,carry_forward_date')
      .eq('report_id', report.id)
      .eq('report_version', report.version)
      .order('title')
      .returns<ReportRow[]>()
    if (e2) throw fromDbError(e2)
    return { date, report, mode: 'snapshot', rows: rows ?? [], metrics: report.metrics, as_of: report.closed_at!, previous_versions: previous }
  }

  const { data: preview, error: e3 } = await supabase.rpc('get_report_preview', { p_organization_id: orgId, p_report_date: date })
  if (e3) throw fromDbError(e3)
  const p = preview as { as_of: string; rows: ReportRow[]; metrics: ReportMetrics }
  return { date, report: report ?? null, mode: 'live', rows: p.rows, metrics: p.metrics, as_of: p.as_of, previous_versions: previous }
}
