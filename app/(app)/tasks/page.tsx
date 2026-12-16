// Task list with filters + pagination. Members see only their own (RLS).
// Tags: FR-013 AC-03 §12 pagination
import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { requireContext, canReview } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { getMembers, nameMap } from '@/lib/data/members'
import { taskFilterSchema } from '@/lib/validation/schemas'
import { PRIORITIES, TASK_STATUSES, type Task } from '@/lib/types'
import { STATUS_META, PRIORITY_LABEL } from '@/lib/tasks/labels'
import { TaskTable } from '@/components/tasks/task-table'
import { RemindButton } from '@/components/tasks/remind-button'
import { EmptyState, Notice, PageHeader } from '@/components/ui/states'
import { PhoneCollapsible } from '@/components/ui/phone-collapsible'

export const metadata: Metadata = { title: 'Tasks' }

// Work still on the owner's plate, so a reminder makes sense.
const REMINDABLE = new Set(['assigned', 'in_progress', 'changes_requested'])

export default async function TasksPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireContext()
  // Team members work from My work; the full task list is the admin view.
  if (!canReview(ctx.role)) redirect('/my-work')
  const raw = Object.fromEntries(Object.entries(await searchParams).filter(([, v]) => v))
  const parsed = taskFilterSchema.safeParse(raw)
  const f = parsed.success ? parsed.data : taskFilterSchema.parse({})
  const supabase = await createClient()

  let q = supabase.from('tasks').select('id,title,status,priority,planned_date,due_at,assignee_id', { count: 'exact' }).eq('organization_id', ctx.organization.id)
  q = q.is('archived_at', null) // a day's tasks leave the list when that day is closed
  if (f.date) q = q.eq('planned_date', f.date)
  if (f.status) q = q.eq('status', f.status)
  if (f.priority) q = q.eq('priority', f.priority)
  if (f.assignee) q = q.eq('assignee_id', f.assignee)
  const from = (f.page - 1) * f.per_page
  const [{ data, count }, members] = await Promise.all([
    q.order('planned_date', { ascending: false }).order('created_at', { ascending: false }).range(from, from + f.per_page - 1).returns<Task[]>(),
    getMembers(ctx.organization.id),
  ])
  const total = count ?? 0
  const names = nameMap(members)
  const pages = Math.max(1, Math.ceil(total / f.per_page))
  const qs = (page: number) => new URLSearchParams({ ...raw, page: String(page) }).toString()

  return (
    <>
      <PageHeader title="Tasks" description="All tasks in your organization. Approved and cancelled tasks leave this list when their day is closed.">
        {ctx.role === 'admin' && <Link href="/tasks/new" className="btn-primary">New task</Link>}
      </PageHeader>
      {!parsed.success && <div className="mb-3"><Notice tone="warn">Some filters were invalid and were ignored.</Notice></div>}
      <PhoneCollapsible
        className="card mb-4 py-1 md:py-4"
        defaultOpen={!!(f.date || f.status || f.priority || f.assignee)}
        summary={<span>Filters{[f.date, f.status, f.priority, f.assignee].filter(Boolean).length > 0 && <span className="muted"> · {[f.date, f.status, f.priority, f.assignee].filter(Boolean).length} active</span>}</span>}
      >
      <form method="get" className="grid grid-cols-2 gap-3 pb-3 sm:grid-cols-5 md:pb-0">
        <div>
          <label htmlFor="f-date" className="label">Planned date</label>
          <input id="f-date" name="date" type="date" defaultValue={f.date} className="input" />
        </div>
        <div>
          <label htmlFor="f-status" className="label">Status</label>
          <select id="f-status" name="status" defaultValue={f.status ?? ''} className="input">
            <option value="">Any</option>
            {TASK_STATUSES.map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="f-priority" className="label">Priority</label>
          <select id="f-priority" name="priority" defaultValue={f.priority ?? ''} className="input">
            <option value="">Any</option>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
        </div>
        {canReview(ctx.role) && (
          <div>
            <label htmlFor="f-assignee" className="label">Owner</label>
            <select id="f-assignee" name="assignee" defaultValue={f.assignee ?? ''} className="input">
              <option value="">Anyone</option>
              {members.filter((m) => m.status === 'active' && !m.removed).map((m) => <option key={m.user_id} value={m.user_id}>{m.name}</option>)}
            </select>
          </div>
        )}
        <div className="col-span-2 flex items-end gap-2 sm:col-span-1">
          <button className="btn-primary flex-1 sm:flex-none">Filter</button>
          <Link href="/tasks" className="btn-ghost">Reset</Link>
        </div>
      </form>
      </PhoneCollapsible>
      {data && data.length > 0 ? (
        <>
          <TaskTable
            tasks={data}
            names={names}
            timeZone={ctx.organization.timezone}
            action={ctx.role === 'admin' ? (t) => t.assignee_id && REMINDABLE.has(t.status)
              ? <RemindButton taskId={t.id} title={t.title} owner={names.get(t.assignee_id) ?? 'the owner'} /> : null : undefined}
          />
          <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="muted">{total} task{total === 1 ? '' : 's'} · page {f.page} of {pages}</span>
            <span className="flex gap-2">
              {f.page > 1 && <Link className="btn-secondary" href={`/tasks?${qs(f.page - 1)}`}>Previous</Link>}
              {f.page < pages && <Link className="btn-secondary" href={`/tasks?${qs(f.page + 1)}`}>Next</Link>}
            </span>
          </nav>
        </>
      ) : (
        <EmptyState title="No tasks match these filters." action={ctx.role === 'admin' ? { href: '/tasks/new', label: 'Create a task' } : undefined} />
      )}
    </>
  )
}
