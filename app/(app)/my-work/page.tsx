// Member's own work grouped by what they need to do next. Identical for every
// role: admins see and act on their own work here exactly as a member does, and
// manage tasks (edit, reassign, review…) from Tasks instead.
// Tags: FR-005 UX-NEXT-ACTION (PRD §8 My Work)
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { getMembers, nameMap } from '@/lib/data/members'
import { nextActionHint } from '@/lib/tasks/transitions'
import type { Task } from '@/lib/types'
import { TaskTable } from '@/components/tasks/task-table'
import { EmptyState, PageHeader } from '@/components/ui/states'

export const metadata: Metadata = { title: 'My work' }

const GROUPS: { title: string; statuses: Task['status'][] }[] = [
  { title: 'Needs your changes', statuses: ['changes_requested'] },
  { title: 'To do', statuses: ['assigned', 'in_progress'] },
  { title: 'Waiting for review', statuses: ['submitted'] },
]

export default async function MyWorkPage() {
  const ctx = await requireContext()
  const supabase = await createClient()
  const [{ data: tasks }, members, { data: done }] = await Promise.all([
    supabase
      .from('tasks')
      .select('*')
      .eq('organization_id', ctx.organization.id)
      .eq('assignee_id', ctx.userId)
      .in('status', ['assigned', 'in_progress', 'submitted', 'changes_requested'])
      .order('due_at', { ascending: true, nullsFirst: false })
      .limit(200)
      .returns<Task[]>(),
    getMembers(ctx.organization.id),
    // Finished work stays reachable for the team (they have no Tasks list).
    supabase
      .from('tasks')
      .select('*')
      .eq('organization_id', ctx.organization.id)
      .eq('assignee_id', ctx.userId)
      .in('status', ['approved', 'cancelled'])
      .is('archived_at', null)
      .gte('updated_at', new Date(Date.now() - 30 * 86400_000).toISOString())
      .order('updated_at', { ascending: false })
      .limit(20)
      .returns<Task[]>(),
  ])
  const names = nameMap(members)
  const actor = { userId: ctx.userId, role: 'member' as const }
  const href = (t: { id: string }) => `/tasks/${t.id}?view=my-work`
  const rank = { urgent: 0, high: 1, medium: 2, low: 3 }

  return (
    <>
      <PageHeader title="My work" description="Your open tasks, most urgent first." />
      {!tasks?.length ? (
        <EmptyState title="You're all caught up.">New assignments will show up here and in your notifications.</EmptyState>
      ) : (
        <div className="space-y-6">
          {GROUPS.map((g) => {
            const list = tasks.filter((t) => g.statuses.includes(t.status)).sort((a, b) => rank[a.priority] - rank[b.priority])
            if (!list.length) return null
            return (
              <section key={g.title} aria-labelledby={`g-${g.title}`}>
                <h2 id={`g-${g.title}`} className="h2 mb-2">{g.title} <span className="muted">({list.length})</span></h2>
                <TaskTable tasks={list} names={names} timeZone={ctx.organization.timezone} hint={(t) => nextActionHint(t, actor)} href={href} />
              </section>
            )
          })}
        </div>
      )}
      {!!done?.length && (
        <details className="mt-8">
          <summary className="h2 flex min-h-11 cursor-pointer items-center">Done recently <span className="muted ml-1">({done.length}, last 30 days)</span></summary>
          <div className="mt-2"><TaskTable tasks={done} names={names} timeZone={ctx.organization.timezone} href={href} /></div>
        </details>
      )}
    </>
  )
}
