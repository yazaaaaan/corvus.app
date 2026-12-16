// Responsive task list: table on desktop, cards on phones.  Tags: FR-013 UX-RESPONSIVE
import Link from 'next/link'
import { StatusBadge, PriorityBadge, OverdueBadge } from '@/components/ui/status-badge'
import { formatDateTime, isOverdue } from '@/lib/dates'
import type { Task } from '@/lib/types'

type Row = Pick<Task, 'id' | 'title' | 'status' | 'priority' | 'planned_date' | 'due_at' | 'assignee_id'>

export function TaskTable({ tasks, names, timeZone, hint, action, href = (t) => `/tasks/${t.id}` }: { tasks: Row[]; names: Map<string, string>; timeZone: string; hint?: (t: Row) => string | null; action?: (t: Row) => React.ReactNode; href?: (t: Row) => string }) {
  const now = new Date()
  return (
    <>
      <ul className="space-y-2 md:hidden">
        {tasks.map((t) => (
          <li key={t.id} className="card p-3">
            <Link href={href(t)} className="link block text-base">{t.title}</Link>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <StatusBadge status={t.status} />
              <PriorityBadge priority={t.priority} />
              {isOverdue(t, now) && <OverdueBadge />}
            </div>
            <p className="muted mt-2">
              {t.assignee_id ? names.get(t.assignee_id) ?? 'Member' : 'Unassigned'} · Due {formatDateTime(t.due_at, timeZone)}
            </p>
            {hint?.(t) && <p className="mt-1 text-sm font-medium text-brand">→ {hint(t)}</p>}
            {action?.(t) && <div className="mt-2">{action(t)}</div>}
          </li>
        ))}
      </ul>
      <div className="card hidden overflow-x-auto p-0 md:block">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Task</th>
              <th scope="col">Status</th>
              <th scope="col">Priority</th>
              <th scope="col">Owner</th>
              <th scope="col">Planned</th>
              <th scope="col">Deadline</th>
              {action && <th scope="col"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td>
                  <Link href={href(t)} className="link">{t.title}</Link>
                  {hint?.(t) && <div className="text-xs font-medium text-brand">→ {hint(t)}</div>}
                </td>
                <td>
                  <div className="flex flex-wrap gap-1"><StatusBadge status={t.status} />{isOverdue(t, now) && <OverdueBadge />}</div>
                </td>
                <td><PriorityBadge priority={t.priority} /></td>
                <td>{t.assignee_id ? names.get(t.assignee_id) ?? 'Member' : <span className="text-ink-soft">Unassigned</span>}</td>
                <td className="whitespace-nowrap">{t.planned_date}</td>
                <td className="whitespace-nowrap">{formatDateTime(t.due_at, timeZone)}</td>
                {action && <td className="text-right">{action(t)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
