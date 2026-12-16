// Task detail: content, acceptance criteria, timeline (event history), comments,
// deliverables, attachments and status actions. Submission + approval
// timestamps are always visible (PRD §8 UX).
// Tags: FR-004 FR-005 FR-006 FR-007 FR-010 FR-014 AC-03 AC-06
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { getMembers, nameMap } from '@/lib/data/members'
import { uuid } from '@/lib/validation/schemas'
import { availableActions, nextActionHint } from '@/lib/tasks/transitions'
import { EVENT_LABEL, STATUS_META } from '@/lib/tasks/labels'
import { addDays, dateInZone, formatDateTime, isOverdue } from '@/lib/dates'
import type { Task, TaskAttachment, TaskComment, TaskEvent } from '@/lib/types'
import { StatusBadge, PriorityBadge, OverdueBadge } from '@/components/ui/status-badge'
import { TaskActions } from '@/components/tasks/task-actions'
import { CommentForm } from '@/components/tasks/comment-form'
import { AttachmentUpload } from '@/components/tasks/attachment-upload'
import { IconHelp, IconLink, IconPaperclip } from '@/components/ui/icons'
import { Linkify } from '@/components/ui/linkify'

export const metadata: Metadata = { title: 'Task' }

export default async function TaskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ view?: string }> }) {
  const { id } = await params
  const { view } = await searchParams
  if (!uuid.safeParse(id).success) notFound()
  const ctx = await requireContext()
  const supabase = await createClient()
  // RLS: returns nothing for tasks outside the caller's scope → 404 (no existence leak).
  const { data: task } = await supabase.from('tasks').select('*').eq('id', id).maybeSingle<Task>()
  if (!task) notFound()

  const [{ data: events }, { data: comments }, { data: attachments }, members] = await Promise.all([
    supabase.from('task_events').select('*').eq('task_id', id).order('created_at').limit(200).returns<TaskEvent[]>(),
    supabase.from('task_comments').select('*').eq('task_id', id).order('created_at').limit(200).returns<TaskComment[]>(),
    supabase.from('task_attachments').select('*').eq('task_id', id).order('created_at').returns<TaskAttachment[]>(),
    getMembers(ctx.organization.id),
  ])
  const names = nameMap(members)
  const tz = ctx.organization.timezone
  // Opened from My Work: everyone gets the team member's view of their own task;
  // admins and reviewers manage it from Tasks.
  const myWork = view === 'my-work' && task.assignee_id === ctx.userId
  const actor = { userId: ctx.userId, role: myWork ? 'member' as const : ctx.role }
  const actions = availableActions(task, actor)
  const who = (uid: string | null | undefined) => (uid ? names.get(uid) ?? 'Former member' : '—')
  const latestFeedback = [...(events ?? [])].reverse().find((e) => e.event_type === 'changes_requested')

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-5">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {ctx.role !== 'member' && !myWork
              ? <Link href="/tasks" className="link text-sm">← Tasks</Link>
              : <Link href="/my-work" className="link text-sm">← My work</Link>}
            {myWork && ctx.role !== 'member' && <Link href={`/tasks/${task.id}`} className="link text-sm">Manage in Tasks →</Link>}
            {task.assignee_id === ctx.userId && <Link href={`/help?task=${task.id}`} className="link inline-flex items-center gap-1.5 text-sm"><IconHelp className="size-4" />Ask a teammate for help</Link>}
          </div>
          <h1 className="h1 mt-1 break-words">{task.title}</h1>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <StatusBadge status={task.status} />
            <PriorityBadge priority={task.priority} />
            {isOverdue(task) && <OverdueBadge />}
          </div>
        </div>

        {task.archived_at && (
          <div role="note" className="tone-neutral rounded-xl border px-3 py-2.5 text-sm text-ink">
            This task was removed from the lists on {formatDateTime(task.archived_at, tz)}. It still appears in past reports and its history.
          </div>
        )}

        {task.status === 'changes_requested' && latestFeedback && (
          <div role="note" className="tone-danger rounded-2xl border p-3 text-sm">
            <p className="font-semibold">Reviewer feedback from {who(latestFeedback.actor_id)}</p>
            <p className="mt-1 whitespace-pre-wrap text-ink"><Linkify text={String(latestFeedback.metadata.feedback ?? '')} /></p>
          </div>
        )}

        <TaskActions
          taskId={task.id}
          actions={actions}
          hint={nextActionHint(task, actor)}
          members={members.filter((m) => m.status === 'active')}
          nextDate={addDays(dateInZone(tz), 1)}
        />

        <KeyFacts className="lg:hidden" task={task} tz={tz} who={who} />

        <section className="card space-y-4" aria-label="Details">
          {/* User text is rendered as plain text (React escapes it) — never as HTML. */}
          <Detail label="Description" value={task.description} />
          <Detail label="Expected output" value={task.expected_output} />
          <Detail label="Acceptance criteria" value={task.acceptance_criteria} />
          {task.cancelled_reason && <Detail label="Cancellation reason" value={task.cancelled_reason} />}
        </section>

        <section className="card space-y-4" aria-labelledby="files-h">
          <h2 id="files-h" className="h2">Deliverables & attachments</h2>
          <ul className="space-y-2 text-sm">
            {(comments ?? []).filter((c) => c.kind === 'deliverable_link').map((c) => (
              <li key={c.id} className="flex items-start gap-2">
                <IconLink className="mt-0.5 size-4 shrink-0 text-ink-soft" />
                <span><a href={c.url!} target="_blank" rel="noopener noreferrer nofollow" className="link break-all">{c.url}</a>
                <span className="muted"> — <Linkify text={c.body} /> · {who(c.author_id)}, {formatDateTime(c.created_at, tz)}</span></span>
              </li>
            ))}
            {(attachments ?? []).map((a) => (
              <li key={a.id} className="flex items-start gap-2">
                <IconPaperclip className="mt-0.5 size-4 shrink-0 text-ink-soft" />
                <span><a href={`/api/tasks/${task.id}/attachments/${a.id}`} className="link break-all">{a.filename}</a>
                <span className="muted"> · {(a.size_bytes / 1024).toFixed(0)} KB · {who(a.uploaded_by)}, {formatDateTime(a.created_at, tz)}</span></span>
              </li>
            ))}
            {!comments?.some((c) => c.kind === 'deliverable_link') && !attachments?.length && <li className="muted">Nothing attached yet.</li>}
          </ul>
          {task.status !== 'cancelled' && (task.assignee_id === ctx.userId || ctx.role !== 'member') && (
            <AttachmentUpload taskId={task.id} organizationId={task.organization_id} />
          )}
        </section>

        <section className="card space-y-4" aria-labelledby="comments-h">
          <h2 id="comments-h" className="h2">Notes & comments</h2>
          <ul className="space-y-3">
            {(comments ?? []).filter((c) => c.kind !== 'deliverable_link').map((c) => (
              <li key={c.id} className="border-l-2 border-line pl-3">
                <p className="text-xs text-ink-soft">
                  <strong className="text-ink">{who(c.author_id)}</strong> · {c.kind === 'progress' ? 'Progress note' : 'Comment'} · {formatDateTime(c.created_at, tz)}
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm"><Linkify text={c.body} /></p>
              </li>
            ))}
            {!comments?.some((c) => c.kind !== 'deliverable_link') && <li className="muted">No notes yet.</li>}
          </ul>
          <CommentForm taskId={task.id} />
        </section>
      </div>

      <aside className="space-y-5">
        <KeyFacts className="hidden lg:block" task={task} tz={tz} who={who} />

        <section className="card" aria-labelledby="hist-h">
          <h2 id="hist-h" className="h2 mb-3">History</h2>
          <ol className="space-y-3 text-sm">
            {(events ?? []).map((e) => (
              <li key={e.id} className="border-l-2 border-brand/40 pl-3">
                <p className="font-medium">{EVENT_LABEL[e.event_type] ?? e.event_type}</p>
                <p className="text-xs text-ink-soft">{who(e.actor_id)} · {formatDateTime(e.created_at, tz)}</p>
                {e.to_status && e.from_status !== e.to_status && (
                  <p className="text-xs text-ink-soft">{e.from_status ? STATUS_META[e.from_status].label : 'New'} → {STATUS_META[e.to_status].label}</p>
                )}
                <EventDetail e={e} who={who} />
              </li>
            ))}
          </ol>
        </section>
      </aside>
    </div>
  )
}

// Rendered near the top on phones (above the long content) and in the sidebar on desktop.
function KeyFacts({ className, task, tz, who }: { className: string; task: Task; tz: string; who: (id: string | null | undefined) => string }) {
  return (
    <section className={`card text-sm ${className}`} aria-label="Key facts">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
        <dt className="text-ink-soft">Owner</dt><dd>{task.assignee_id ? who(task.assignee_id) : 'Unassigned'}</dd>
        <dt className="text-ink-soft">Planned</dt><dd>{task.planned_date}</dd>
        <dt className="text-ink-soft">Deadline</dt><dd>{formatDateTime(task.due_at, tz)}</dd>
        <dt className="text-ink-soft">Submitted</dt><dd>{formatDateTime(task.submitted_at, tz)}</dd>
        <dt className="text-ink-soft">Approved</dt><dd>{task.approved_at ? `${formatDateTime(task.approved_at, tz)} by ${who(task.approved_by)}` : '—'}</dd>
        <dt className="text-ink-soft">Created by</dt><dd>{who(task.created_by)}</dd>
      </dl>
      <p className="hint mt-3">Times shown in {tz}. All timestamps are server-generated.</p>
    </section>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-soft">{label}</h3>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{value ? <Linkify text={value} /> : <span className="text-ink-soft">—</span>}</p>
    </div>
  )
}

function EventDetail({ e, who }: { e: TaskEvent; who: (id: string | null | undefined) => string }) {
  const m = e.metadata as Record<string, string | null | undefined>
  if (e.event_type === 'reassigned' || e.event_type === 'assigned') {
    return <p className="text-xs">{m.previous_assignee_id ? `${who(m.previous_assignee_id)} → ` : ''}{who(m.new_assignee_id)}</p>
  }
  const text = m.feedback ?? m.reason ?? m.note
  if (e.event_type === 'carried_forward') return <p className="text-xs">{m.from_date} → {m.to_date}{m.reason ? <> · <Linkify text={m.reason} /></> : null}</p>
  if (e.event_type === 'attachment_added') return <p className="text-xs break-all">{m.filename}</p>
  return text ? <p className="whitespace-pre-wrap break-words text-xs">“<Linkify text={text} />”</p> : null
}
