// Status shown as a coloured dot + text label (never colour alone).  Tags: UX-A11Y FR-006
import { STATUS_META, PRIORITY_LABEL } from '@/lib/tasks/labels'
import type { Priority, TaskStatus } from '@/lib/types'
import { IconArrowUp, IconClock } from '@/components/ui/icons'

const TONE: Record<string, string> = {
  neutral: 'tone-neutral text-ink',
  info: 'tone-info',
  warn: 'tone-warn',
  danger: 'tone-danger',
  success: 'tone-success',
  muted: 'tone-neutral',
}

export function StatusBadge({ status }: { status: TaskStatus }) {
  const m = STATUS_META[status]
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium ${TONE[m.tone]}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {m.label}
    </span>
  )
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  const strong = priority === 'urgent' || priority === 'high'
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs ${strong ? 'border-danger-line font-medium text-danger' : 'border-line text-ink-soft'}`}>
      {strong && <IconArrowUp className="size-3" />}
      {PRIORITY_LABEL[priority]}
      <span className="sr-only"> priority</span>
    </span>
  )
}

export function OverdueBadge() {
  return (
    <span className="tone-danger inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium">
      <IconClock className="size-3" /> Overdue
    </span>
  )
}
