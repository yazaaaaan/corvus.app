// Past meetings (last 90 days), newest first, with held / no-show and a
// show-up rate per source.  Tags: MEETINGS
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { yungPeople, loadMeetingsBetween } from '@/lib/meetings/load'
import { EmptyState } from '@/components/ui/states'
import { MeetingCard, byDay, dayLabel } from '../ui'

export const metadata: Metadata = { title: 'Past meetings' }

export default async function PastMeetings() {
  const ctx = await requireContext(['admin', 'reviewer'])
  const tz = ctx.organization.timezone
  const [all, people] = await Promise.all([
    loadMeetingsBetween(ctx.organization.id, new Date(Date.now() - 90 * 86400_000).toISOString(), new Date().toISOString(), { ascending: false }),
    yungPeople(ctx.organization.id),
  ])
  if (!all.length) return <EmptyState title="No meetings in the last 90 days." />
  const live = all.filter((m) => m.status === 'booked')
  const isYung = (m: (typeof all)[number]) => m.utm_source === 'yung' || people.has(m.invitee_email)
  const rate = (xs: typeof all) => {
    const marked = xs.filter((m) => m.outcome)
    return marked.length ? `${Math.round((marked.filter((m) => m.outcome === 'held').length / marked.length) * 100)}% held` : 'not marked yet'
  }
  return (
    <>
      <p className="muted mb-3">
        Last 90 days: {live.length} meetings · Yung {live.filter(isYung).length} ({rate(live.filter(isYung))}) ·
        outside Yung {live.filter((m) => !isYung(m)).length} ({rate(live.filter((m) => !isYung(m)))})
      </p>
      <div className="space-y-5">
        {[...byDay(all, tz).entries()].map(([d, ms]) => (
          <section key={d} aria-label={dayLabel(ms[0]!.start_at, tz)}>
            <h2 className="h2 mb-2">{dayLabel(ms[0]!.start_at, tz)}</h2>
            <ul className="space-y-3">{ms.map((m) => <MeetingCard key={m.id} m={m} timeZone={tz} people={people} showOutcome />)}</ul>
          </section>
        ))}
      </div>
    </>
  )
}
