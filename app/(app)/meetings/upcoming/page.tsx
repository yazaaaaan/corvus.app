// Upcoming meetings: every live booking from now on, grouped by day.  Tags: MEETINGS
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { yungPeople, loadMeetingsBetween } from '@/lib/meetings/load'
import { EmptyState } from '@/components/ui/states'
import { MeetingCard, byDay, dayLabel } from '../ui'

export const metadata: Metadata = { title: 'Upcoming meetings' }

export default async function UpcomingMeetings() {
  const ctx = await requireContext(['admin', 'reviewer'])
  const tz = ctx.organization.timezone
  const [all, people] = await Promise.all([
    loadMeetingsBetween(ctx.organization.id, new Date().toISOString(), new Date(Date.now() + 180 * 86400_000).toISOString()),
    yungPeople(ctx.organization.id),
  ])
  const meetings = all.filter((m) => m.status === 'booked')
  if (!meetings.length) return <EmptyState title="No upcoming meetings." />
  const yung = meetings.filter((m) => m.utm_source === 'yung' || people.has(m.invitee_email)).length
  return (
    <>
      <p className="muted mb-3">{meetings.length} upcoming · {yung} booked by Yung · {meetings.length - yung} outside Yung</p>
      <div className="space-y-5">
        {[...byDay(meetings, tz).entries()].map(([d, ms]) => (
          <section key={d} aria-label={dayLabel(ms[0]!.start_at, tz)}>
            <h2 className="h2 mb-2">{dayLabel(ms[0]!.start_at, tz)}</h2>
            <ul className="space-y-3">{ms.map((m) => <MeetingCard key={m.id} m={m} timeZone={tz} people={people} />)}</ul>
          </section>
        ))}
      </div>
    </>
  )
}
