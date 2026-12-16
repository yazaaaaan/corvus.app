// One day: every Calendly booking on that date (org time zone), in full.
// Tags: MEETINGS
import Link from 'next/link'
import { addDays, dateInZone } from '@/lib/dates'
import { yungPeople, loadMeetingsBetween } from '@/lib/meetings/load'
import { EmptyState } from '@/components/ui/states'
import { DayPicker } from './controls'
import { MeetingCard, dayRange } from './ui'

const fmtDay = (d: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${d}T00:00:00Z`))

export async function DayView({ orgId, tz, date }: { orgId: string; tz: string; date: string }) {
  const today = dateInZone(tz)
  const { from, to } = dayRange(date, tz)
  const [meetings, people] = await Promise.all([loadMeetingsBetween(orgId, from, to), yungPeople(orgId)])
  const live = meetings.filter((m) => m.status === 'booked')
  const isPast = date < today
  const sub = date === today ? 'Today' : date === addDays(today, 1) ? 'Tomorrow' : date === addDays(today, -1) ? 'Yesterday' : ''

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/meetings?date=${addDays(date, -1)}`} className="btn-secondary btn-sm px-2.5" aria-label="Previous day">‹</Link>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xl font-semibold tracking-[-0.02em]">{fmtDay(date)}</p>
          <p className="muted">{sub}{sub && ' · '}{live.length} {live.length === 1 ? 'meeting' : 'meetings'}</p>
        </div>
        <DayPicker date={date} />
        {date !== today && <Link href={`/meetings?date=${today}`} className="btn-secondary btn-sm">Today</Link>}
        <Link href={`/meetings?month=${date.slice(0, 7)}`} className="btn-secondary btn-sm">Month</Link>
        <Link href={`/meetings?date=${addDays(date, 1)}`} className="btn-secondary btn-sm px-2.5" aria-label="Next day">›</Link>
      </div>
      {meetings.length === 0
        ? <EmptyState title="No meetings booked for this day." />
        : <ul className="space-y-3">{meetings.map((m) => <MeetingCard key={m.id} m={m} timeZone={tz} people={people} showOutcome={isPast || date === today} />)}</ul>}
    </>
  )
}
