// Editing is allowed only before work starts (draft/assigned).  Tags: FR-003 §4.1
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { getMembers } from '@/lib/data/members'
import { uuid } from '@/lib/validation/schemas'
import type { Task } from '@/lib/types'
import { TaskForm } from '@/components/tasks/task-form'
import { Notice, PageHeader } from '@/components/ui/states'

export const metadata: Metadata = { title: 'Edit task' }

export default async function EditTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!uuid.safeParse(id).success) notFound()
  const ctx = await requireContext(['admin'])
  const supabase = await createClient()
  const { data: task } = await supabase.from('tasks').select('*').eq('id', id).maybeSingle<Task>()
  if (!task) notFound()
  // Active people, plus the current owner so the picker still shows who has it.
  const members = (await getMembers(ctx.organization.id)).filter((m) => m.status === 'active' || m.user_id === task.assignee_id)
  return (
    <>
      <PageHeader title="Edit task" />
      {['draft', 'assigned'].includes(task.status) ? (
        <TaskForm mode="edit" task={task} timeZone={ctx.organization.timezone} members={members} defaultDate={task.planned_date} />
      ) : (
        <Notice tone="warn">This task can no longer be edited because work has started. Use comments, reassignment or carry-forward instead.</Notice>
      )}
    </>
  )
}
