// Create / edit task form (React Hook Form + Zod, PRD §9).
// Deadlines are entered in the ORGANIZATION's timezone and converted to UTC.
// Tags: FR-003 SEC-INPUT RPT-TZ
'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { zonedLocalToUtc, utcToZonedLocal } from '@/lib/dates'
import { PRIORITIES, type Task } from '@/lib/types'
import { PRIORITY_LABEL } from '@/lib/tasks/labels'
import { isoDate } from '@/lib/validation/schemas'
import { Notice } from '@/components/ui/states'

const formSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200),
  description: z.string().max(10000),
  expected_output: z.string().max(4000),
  acceptance_criteria: z.string().max(4000),
  priority: z.enum(PRIORITIES),
  planned_date: isoDate,
  due_local: z.string(),
  assignee_id: z.string(),
})
type FormValues = z.infer<typeof formSchema>

export function TaskForm({
  mode,
  timeZone,
  members,
  task,
  defaultDate,
}: {
  mode: 'create' | 'edit'
  timeZone: string
  members: { user_id: string; name: string }[]
  task?: Task
  defaultDate: string
}) {
  const router = useRouter()
  const [navigating, navigate] = useTransition()
  const [serverError, setServerError] = useState<string | null>(null)
  // One idempotency key per form instance: double-submits create one task.
  const [requestId] = useState(() => crypto.randomUUID())
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: task?.title ?? '',
      description: task?.description ?? '',
      expected_output: task?.expected_output ?? '',
      acceptance_criteria: task?.acceptance_criteria ?? '',
      priority: task?.priority ?? 'medium',
      planned_date: task?.planned_date ?? defaultDate,
      due_local: task?.due_at ? utcToZonedLocal(task.due_at, timeZone) : '',
      assignee_id: task?.assignee_id ?? '',
    },
  })

  async function onSubmit(v: FormValues) {
    setServerError(null)
    const payload = {
      title: v.title,
      description: v.description,
      expected_output: v.expected_output,
      acceptance_criteria: v.acceptance_criteria,
      priority: v.priority,
      planned_date: v.planned_date,
      due_at: v.due_local ? zonedLocalToUtc(v.due_local, timeZone) : null,
    }
    const res = mode === 'create'
      ? await api<Task>('/api/tasks', 'POST', { ...payload, assignee_id: v.assignee_id || null, request_id: requestId })
      : await api<Task>(`/api/tasks/${task!.id}`, 'PATCH', { ...payload, expected_version: task!.version })
    if (!res.ok) {
      setServerError(res.details?.map((d) => `${d.path}: ${d.message}`).join(' · ') || res.message)
      return
    }
    // Changing the owner goes through the assign action so both people get notified.
    if (mode === 'edit' && v.assignee_id && v.assignee_id !== (task!.assignee_id ?? '')) {
      const r = await api<Task>(`/api/tasks/${task!.id}/assign`, 'POST', { assignee_id: v.assignee_id, request_id: requestId })
      if (!r.ok) {
        setServerError(`Details saved, but the owner was not changed: ${r.message}`)
        return
      }
    }
    toast(mode === 'create' ? 'Task created' : 'Task saved')
    navigate(() => router.push(`/tasks/${res.data.id}`)) // a fresh page load; keeps the button busy until it shows
  }

  const err = (k: keyof FormValues) => errors[k] && <p className="field-error" role="alert">{errors[k]?.message}</p>

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="card space-y-4" noValidate>
      {serverError && <Notice tone="error">{serverError}</Notice>}
      <div>
        <label htmlFor="title" className="label">Title <span className="text-danger">*</span></label>
        <input id="title" className="input" maxLength={200} aria-invalid={!!errors.title} {...register('title')} />
        {err('title')}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="planned_date" className="label">Planned date <span className="text-danger">*</span></label>
          <input id="planned_date" type="date" className="input" {...register('planned_date')} />
          {err('planned_date')}
        </div>
        <div>
          <label htmlFor="due_local" className="label">Deadline</label>
          <input id="due_local" type="datetime-local" className="input" {...register('due_local')} />
          <p className="hint">In {timeZone}</p>
        </div>
        <div>
          <label htmlFor="priority" className="label">Priority</label>
          <select id="priority" className="input" {...register('priority')}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label htmlFor="assignee_id" className="label">Owner</label>
        <select id="assignee_id" className="input" {...register('assignee_id')}>
          {!task?.assignee_id && <option value="">Leave unassigned (draft)</option>}
          {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.name}</option>)}
        </select>
        <p className="hint">{task?.assignee_id ? 'Changing the owner notifies both the new and the previous owner.' : 'Assigning now notifies the owner immediately.'}</p>
      </div>
      <div>
        <label htmlFor="description" className="label">Description</label>
        <textarea id="description" rows={4} className="input" maxLength={10000} {...register('description')} />
      </div>
      <div>
        <label htmlFor="expected_output" className="label">Expected output / deliverable</label>
        <textarea id="expected_output" rows={2} className="input" maxLength={4000} {...register('expected_output')} />
      </div>
      <div>
        <label htmlFor="acceptance_criteria" className="label">Acceptance criteria</label>
        <textarea id="acceptance_criteria" rows={3} className="input" maxLength={4000} {...register('acceptance_criteria')} />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={() => router.back()}>Cancel</button>
        <button className="btn-primary" disabled={isSubmitting || navigating} aria-busy={isSubmitting || navigating}>
          {isSubmitting || navigating ? 'Saving…' : mode === 'create' ? 'Create task' : 'Save changes'}
        </button>
      </div>
    </form>
  )
}
