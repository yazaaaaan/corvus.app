// Approval queue: submitted work, evidence, submission time, review actions.
// Admins see every submission, their own and overdue ones included; reviewers
// don't see their own (they can't approve them).
// Tags: FR-007 AC-05 (PRD §8 Approval queue)
import Link from 'next/link'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { getMembers, nameMap } from '@/lib/data/members'
import { formatDateTime } from '@/lib/dates'
import type { Task, TaskComment } from '@/lib/types'
import { PriorityBadge } from '@/components/ui/status-badge'
import { TaskActions } from '@/components/tasks/task-actions'
import { EmptyState, PageHeader } from '@/components/ui/states'
import { IconLink } from '@/components/ui/icons'
import { Linkify } from '@/components/ui/linkify'

export const metadata: Metadata = { title: 'Approvals' }

export default async function ApprovalsPage() {
  const ctx = await requireContext(['admin', 'reviewer'])
  const supabase = await createClient()
  let query = supabase
    .from('tasks')
    .select('*')
    .eq('organization_id', ctx.organization.id)
    .eq('status', 'submitted')
  if (ctx.role !== 'admin') query = query.neq('assignee_id', ctx.userId)
  const { data: tasks } = await query
    .order('submitted_at')
    .limit(50)
    .returns<Task[]>()
  const ids = (tasks ?? []).map((t) => t.id)
  const [{ data: links }, members] = await Promise.all([
    ids.length
      ? supabase.from('task_comments').select('*').in('task_id', ids).eq('kind', 'deliverable_link').order('created_at', { ascending: false }).returns<TaskComment[]>()
      : Promise.resolve({ data: [] as TaskComment[] }),
    getMembers(ctx.organization.id),
  ])
  const names = nameMap(members)
  const tz = ctx.organization.timezone

  return (
    <>
      <PageHeader title="Approval queue" description="Oldest submissions first. Approval and change requests are recorded with your name and a server timestamp." />
      {!tasks?.length ? (
        <EmptyState title="No submissions waiting for you." />
      ) : (
        <ul className="space-y-4">
          {tasks.map((t) => {
            const evidence = (links ?? []).filter((l) => l.task_id === t.id)
            return (
              <li key={t.id} className="card space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <Link href={`/tasks/${t.id}`} className="link text-base">{t.title}</Link>
                    <p className="muted">
                      {names.get(t.assignee_id ?? '') ?? 'Member'} · submitted {formatDateTime(t.submitted_at, tz)} · due {formatDateTime(t.due_at, tz)}
                    </p>
                  </div>
                  <PriorityBadge priority={t.priority} />
                </div>
                {t.acceptance_criteria && (
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">Acceptance criteria</summary>
                    <p className="mt-1 whitespace-pre-wrap text-sm"><Linkify text={t.acceptance_criteria} /></p>
                  </details>
                )}
                {evidence.length > 0 && (
                  <ul className="text-sm">
                    {evidence.map((l) => (
                      <li key={l.id} className="flex items-start gap-1.5"><IconLink className="mt-0.5 size-4 shrink-0 text-ink-soft" /><span><a className="link break-all" href={l.url!} target="_blank" rel="noopener noreferrer nofollow">{l.url}</a> — <Linkify text={l.body} /></span></li>
                    ))}
                  </ul>
                )}
                <TaskActions taskId={t.id} actions={['approve', 'request_changes']} hint={null} members={[]} nextDate="" />
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
