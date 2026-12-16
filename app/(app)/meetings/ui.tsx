// Shared pieces for the Meetings pages (server-safe). Answers and names come
// from whoever booked, so they are shown as plain text.  Tags: MEETINGS SEC-XSS
import Link from 'next/link'
import { addDays, dateInZone, zonedLocalToUtc } from '@/lib/dates'
import { bookedByYung } from '@/lib/meetings/calendly'
import type { Meeting } from '@/lib/meetings/load'
import { Pill, PlainText } from '../leads/ui'
import { OutcomeButtons } from './controls'

export type Person = { id: string; first_name: string; last_name: string; title: string }

/** [start, end) of a calendar day in the org's time zone, as UTC ISO strings. */
export function dayRange(date: string, timeZone: string) {
  return { from: zonedLocalToUtc(`${date}T00:00`, timeZone), to: zonedLocalToUtc(`${addDays(date, 1)}T00:00`, timeZone) }
}

const time = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
export const dayLabel = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(iso))

/** Group meetings by their day in the org's time zone (input order kept). */
export function byDay(meetings: Meeting[], timeZone: string) {
  const out = new Map<string, Meeting[]>()
  for (const m of meetings) {
    const d = dateInZone(timeZone, new Date(m.start_at))
    out.set(d, [...(out.get(d) ?? []), m])
  }
  return out
}

export function MeetingCard({ m, timeZone, people, showOutcome = false }: {
  m: Meeting
  timeZone: string
  people: Map<string, Person>
  showOutcome?: boolean
}) {
  const person = m.invitee_email ? people.get(m.invitee_email) : undefined
  const yung = bookedByYung(m, new Set(people.keys()))
  const cancelled = m.status === 'cancelled'
  return (
    <li className={`card ${cancelled ? 'opacity-70' : yung ? 'border-l-4 border-l-success' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold tabular-nums text-ink-soft">
            {time(m.start_at, timeZone)}{m.end_at && `–${time(m.end_at, timeZone)}`}
            {m.event_name && <span className="font-normal"> · {m.event_name}</span>}
          </p>
          <p className={`mt-0.5 font-semibold ${cancelled ? 'line-through' : ''}`}>{m.invitee_name || 'Someone'}</p>
          {m.invitee_email && <p className="break-all text-sm text-ink-soft">{m.invitee_email}</p>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {yung ? <Pill tone="success">Booked by Yung</Pill> : <Pill tone="neutral">Outside Yung</Pill>}
          {cancelled && <Pill tone="danger">Cancelled</Pill>}
          {m.rescheduled && <Pill tone="info">Rescheduled</Pill>}
          {m.outcome === 'held' && <Pill tone="success">Held</Pill>}
          {m.outcome === 'no_show' && <Pill tone="warn">No-show</Pill>}
        </div>
      </div>
      {person && (
        <p className="mt-2 text-sm">
          Yung lead: <Link className="link" href={`/leads/people?open=${person.id}`}>{[person.first_name, person.last_name].filter(Boolean).join(' ') || 'Open lead'}</Link>
          {person.title && <span className="text-ink-soft">, {person.title}</span>}
        </p>
      )}
      {cancelled && m.cancel_reason && <p className="mt-2 text-sm text-ink-soft">Reason: {m.cancel_reason}</p>}
      {!cancelled && m.join_url && <a className="link mt-2 inline-block text-sm" href={m.join_url} target="_blank" rel="noopener noreferrer nofollow">Join link ↗</a>}
      {m.answers.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm">Their answers ({m.answers.length})</summary>
          <dl className="mt-2 space-y-2">
            {m.answers.map((a, i) => (
              <div key={i}>
                <dt className="text-xs font-semibold text-ink-soft">{a.question}</dt>
                <dd><PlainText text={a.answer || '—'} /></dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {showOutcome && !cancelled && new Date(m.start_at).getTime() <= Date.now() && <div className="mt-3"><OutcomeButtons id={m.id} outcome={m.outcome} /></div>}
    </li>
  )
}
