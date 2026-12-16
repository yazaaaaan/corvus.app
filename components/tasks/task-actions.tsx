// Status actions for one task. Buttons reflect lib/tasks/transitions.ts; the
// server re-validates state + permission on every call. Each action sends a
// fresh idempotency key so double-clicks/retries can't duplicate events.
// Tags: FR-005 FR-006 FR-007 FR-012 AC-04 AC-05 UX-CONFIRM UX-NEXT-ACTION
'use client'
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { api } from '@/lib/client/api'
import { showNavProgress } from '@/lib/client/nav'
import { toast } from '@/lib/client/toast'
import type { TaskAction } from '@/lib/tasks/transitions'
import { ActionDialog } from '@/components/ui/action-dialog'
import { Notice } from '@/components/ui/states'
import { useRefresh } from '@/lib/client/use-refresh'

export function TaskActions({
  taskId,
  actions,
  hint,
  members,
  nextDate,
}: {
  taskId: string
  actions: TaskAction[]
  hint: string | null
  members: { user_id: string; name: string }[]
  nextDate: string
}) {
  const router = useRouter()
  const [working, setBusy] = useState(false)
  const [refreshing, refresh] = useRefresh()
  const busy = working || refreshing
  const [error, setError] = useState<string | null>(null)

  // Dialog actions: ActionDialog re-fetches the page itself once this succeeds.
  async function run(path: string, body: Record<string, unknown> = {}, success = 'Done.') {
    const res = await api(`/api/tasks/${taskId}/${path}`, 'POST', body, { idempotent: !['comments', 'carry-forward', 'archive'].includes(path) })
    if (!res.ok) return res.message
    toast(success)
    return null
  }

  async function quick(path: string, success: string) {
    if (busy) return
    setBusy(true)
    setError(null)
    const err = await run(path, {}, success)
    setBusy(false)
    if (err) setError(err)
    else refresh()
  }

  if (actions.length === 0 && !hint) return null

  return (
    <section aria-labelledby="actions-h" className="card space-y-3">
      <h2 id="actions-h" className="h2">Next action</h2>
      {hint && <p className="text-sm font-medium text-brand">→ {hint}</p>}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {actions.includes('start') && (
          <button className="btn-primary" disabled={busy} onClick={() => quick('start', 'Work started.')}>Start work</button>
        )}
        {actions.includes('resume') && (
          <button className="btn-primary" disabled={busy} onClick={() => quick('start', 'Resumed — address the feedback, then resubmit.')}>Resume work</button>
        )}
        {actions.includes('submit') && (
          <ActionDialog
            trigger="Submit for review"
            triggerClass="btn-primary"
            title="Submit for review"
            description="Submission does not mark the task approved — a reviewer will approve or request changes."
            confirmLabel="Submit"
            fields={[
              { name: 'deliverable_url', label: 'Deliverable link (https://)', type: 'url', placeholder: 'https://…' },
              { name: 'note', label: 'Note for the reviewer', type: 'textarea' },
            ]}
            onConfirm={(v) => run('submit', { note: v.note ?? '', deliverable_url: v.deliverable_url || null }, 'Submitted. The reviewer has been notified.')}
          />
        )}
        {actions.includes('approve') && (
          <ActionDialog
            trigger="Approve"
            triggerClass="btn-primary"
            title="Approve this work"
            description="Records you as approver with a server timestamp and notifies the assignee."
            confirmLabel="Approve"
            fields={[{ name: 'note', label: 'Note (optional)', type: 'textarea' }]}
            onConfirm={(v) => run('approve', { note: v.note ?? '' }, 'Approved.')}
          />
        )}
        {actions.includes('request_changes') && (
          <ActionDialog
            trigger="Request changes"
            title="Request changes"
            description="Feedback is required and is sent to the assignee."
            confirmLabel="Send back"
            fields={[{ name: 'feedback', label: 'What needs to change?', type: 'textarea', required: true }]}
            onConfirm={(v) => run('request-changes', { feedback: v.feedback }, 'Returned with feedback.')}
          />
        )}
        {actions.includes('reopen') && (
          <ActionDialog
            trigger="Reopen"
            title="Reopen approved work"
            description="Clears the approval. The reason and previous approver stay in the history."
            confirmLabel="Reopen"
            confirmClass="btn-danger"
            fields={[
              { name: 'target', label: 'Return to', type: 'select', required: true, options: [{ value: 'changes_requested', label: 'Changes requested' }, { value: 'in_progress', label: 'In progress' }] },
              { name: 'reason', label: 'Reason', type: 'textarea', required: true },
            ]}
            onConfirm={(v) => run('reopen', { target: v.target, reason: v.reason }, 'Reopened.')}
          />
        )}
        {actions.includes('assign') && (
          <ActionDialog
            trigger="Assign / reassign"
            title="Assign owner"
            description="Reassignment is recorded in history and both people are notified."
            confirmLabel="Assign"
            fields={[{ name: 'assignee_id', label: 'Owner', type: 'select', required: true, options: members.map((m) => ({ value: m.user_id, label: m.name })) }]}
            onConfirm={(v) => run('assign', { assignee_id: v.assignee_id }, 'Assigned.')}
          />
        )}
        {actions.includes('carry_forward') && (
          <ActionDialog
            trigger="Carry forward"
            title="Move to a later day"
            description="Changes the planned date only; status and history are kept."
            confirmLabel="Carry forward"
            fields={[
              { name: 'new_date', label: 'New planned date', type: 'date', required: true, defaultValue: nextDate },
              { name: 'reason', label: 'Reason', type: 'textarea' },
            ]}
            onConfirm={(v) => run('carry-forward', { new_date: v.new_date, reason: v.reason ?? '' }, 'Carried forward.')}
          />
        )}
        {actions.includes('edit') && <Link href={`/tasks/${taskId}/edit`} className="btn-secondary">Edit</Link>}
        {actions.includes('delete') && (
          <ActionDialog
            trigger="Delete task"
            triggerClass="btn-ghost text-danger"
            title="Delete this cancelled task?"
            description="It disappears from every list. Past daily reports and its history keep it."
            confirmLabel="Delete"
            confirmClass="btn-danger"
            refresh={false}
            onConfirm={async () => {
              const err = await run('archive', {}, 'Task deleted.')
              if (!err) { showNavProgress(); router.push('/tasks') }
              return err
            }}
          />
        )}
        {actions.includes('cancel') && (
          <ActionDialog
            trigger="Cancel task"
            triggerClass="btn-ghost text-danger"
            title="Cancel this task?"
            description="Cancelled tasks are kept for history but can no longer be worked on."
            confirmLabel="Cancel task"
            confirmClass="btn-danger"
            fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
            onConfirm={(v) => run('cancel', { reason: v.reason }, 'Task cancelled.')}
          />
        )}
      </div>
    </section>
  )
}
