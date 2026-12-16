// Metric tiles. Rates always show numerator/denominator; reviewer backlog is
// shown separately from execution delay (PRD §14.2 caution).
// Tags: FR-011 AC-09 RPT-METRICS
import { METRIC_HELP, summarize } from '@/lib/reports/metrics'
import type { ReportMetrics } from '@/lib/types'

export function MetricsGrid({ m }: { m: ReportMetrics }) {
  const s = summarize(m)
  const tiles: { label: string; value: string; help?: string; tone?: string }[] = [
    { label: 'Planned', value: `${m.planned}`, help: m.cancelled ? `${m.cancelled} cancelled` : undefined },
    { label: 'Approved', value: s.approvalCompletion.label, help: METRIC_HELP.approvalCompletion },
    { label: 'Submitted or approved', value: s.submission.label, help: METRIC_HELP.submission },
    { label: 'Approved on time', value: s.onTimeApproval.label, help: METRIC_HELP.onTimeApproval },
    { label: 'Awaiting review', value: `${m.submitted_pending}`, help: `${METRIC_HELP.pendingReview}${m.pending_review_past_due ? ` ${m.pending_review_past_due} past deadline.` : ''}`, tone: 'warn' },
    { label: 'In progress', value: `${m.in_progress}` },
    { label: 'Changes requested', value: `${m.changes_requested}` },
    { label: 'Not started', value: `${m.not_started}` },
    { label: 'Overdue', value: `${m.overdue}`, help: METRIC_HELP.overdue, tone: m.overdue ? 'danger' : undefined },
    { label: 'Carried forward', value: `${m.carried_forward}` },
  ]
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {tiles.map((t) => (
        <div key={t.label} className={`card p-3 ${t.tone === 'danger' ? 'border-danger-line' : t.tone === 'warn' ? 'border-warn-line' : ''}`}>
          <dt className="text-xs font-medium text-ink-soft">{t.label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{t.value}</dd>
          {t.help && <dd className="mt-1 text-[11px] leading-snug text-ink-soft">{t.help}</dd>}
        </div>
      ))}
    </dl>
  )
}
