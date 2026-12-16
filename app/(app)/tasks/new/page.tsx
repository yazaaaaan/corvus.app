// Tags: FR-003 AC-01
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { getMembers } from '@/lib/data/members'
import { dateInZone, addDays } from '@/lib/dates'
import { isoDate } from '@/lib/validation/schemas'
import { TaskForm } from '@/components/tasks/task-form'
import { PageHeader } from '@/components/ui/states'

export const metadata: Metadata = { title: 'New task' }

export default async function NewTaskPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const ctx = await requireContext(['admin'])
  const members = (await getMembers(ctx.organization.id)).filter((m) => m.status === 'active')
  const sp = await searchParams
  const today = dateInZone(ctx.organization.timezone)
  const defaultDate = isoDate.safeParse(sp.date).success ? sp.date! : today
  return (
    <>
      <PageHeader title="New task" description={`Plan for today (${today}) or tomorrow (${addDays(today, 1)}).`} />
      <TaskForm mode="create" timeZone={ctx.organization.timezone} members={members} defaultDate={defaultDate} />
    </>
  )
}
