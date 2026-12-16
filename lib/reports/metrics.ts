// Presentation of the metrics computed by app.metrics_for() in the database —
// the single definition shared by the dashboard and closed reports (PRD §14.2).
// Rates always show numerator AND denominator.
// Tags: FR-011 AC-09 RPT-METRICS
import type { ReportMetrics } from '@/lib/types'

export type Rate = { numerator: number; denominator: number; percent: number | null; label: string }

export function rate(numerator: number, denominator: number): Rate {
  const percent = denominator > 0 ? Math.round((numerator / denominator) * 100) : null
  return { numerator, denominator, percent, label: `${numerator}/${denominator}${percent === null ? '' : ` (${percent}%)`}` }
}

export function summarize(m: ReportMetrics) {
  return {
    approvalCompletion: rate(m.approved, m.denominator),
    submission: rate(m.approved + m.submitted_pending, m.denominator),
    onTimeApproval: rate(m.approved_on_time, m.with_deadline),
  }
}

export const METRIC_HELP = {
  approvalCompletion: 'Approved ÷ planned (cancelled tasks excluded from the denominator).',
  submission: 'Submitted or approved ÷ planned (cancelled excluded).',
  onTimeApproval: 'Approved on or before deadline ÷ planned tasks that have a deadline.',
  overdue: 'Past deadline and not yet submitted, approved or cancelled (execution delay).',
  pendingReview: 'Submitted and waiting for a reviewer — reviewer turnaround, not member performance.',
} as const

export const EMPTY_METRICS: ReportMetrics = {
  planned: 0, denominator: 0, approved: 0, approved_on_time: 0, with_deadline: 0, submitted_pending: 0,
  pending_review_past_due: 0, in_progress: 0, changes_requested: 0, not_started: 0, overdue: 0, cancelled: 0,
  carried_forward: 0,
}
