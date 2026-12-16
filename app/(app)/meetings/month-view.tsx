// Month calendar: the whole month at once, every booking in its day (org
// time zone), like a wall calendar. A day opens that day in full. Names come
// from whoever booked, so they're rendered as plain text.  Tags: MEETINGS SEC-XSS
import Link from 'next/link'
import { dateInZone } from '@/lib/dates'
import { bookedByYung } from '@/lib/meetings/calendly'
import { yungPeople, loadMeetingsBetween, type Meeting } from '@/lib/meetings/load'
import { WEEKDAYS, addMonths, monthGrid, monthTitle } from '@/lib/meetings/month'
import { byDay, dayRange } from './ui'

const MAX_CHIPS = 3 // per day on larger screens; the rest go behind "+N more"

const time = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
const fullDay = (d: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${d}T00:00:00Z`))

export async function MonthView({ orgId, tz, month }: { orgId: string; tz: string; month: string }) {
  const today = dateInZone(tz)
  const weeks = monthGrid(month)
  const first = weeks[0]![0]!
  const last = weeks[weeks.length - 1]![6]!
  const [meetings, people] = await Promise.all([
    loadMeetingsBetween(orgId, dayRange(first, tz).from, dayRange(last, tz).to, { limit: 2000 }),
    yungPeople(orgId),
  ])
  const emails = new Set(people.keys())
  const days = byDay(meetings, tz)
  const inMonth = meetings.filter((m) => m.status === 'booked' && dateInZone(tz, new Date(m.start_at)).startsWith(month))
  const yung = inMonth.filter((m) => bookedByYung(m, emails)).length
  const thisMonth = today.slice(0, 7)

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Link href={`/meetings?month=${addMonths(month, -1)}`} className="btn-secondary btn-sm px-2.5" aria-label="Previous month">‹</Link>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-semibold tracking-[-0.02em]">{monthTitle(month)}</h2>
          <p className="muted">{inMonth.length} {inMonth.length === 1 ? 'meeting' : 'meetings'} · {yung} booked by Yung · {inMonth.length - yung} outside Yung</p>
        </div>
        {month !== thisMonth && <Link href={`/meetings?month=${thisMonth}`} className="btn-secondary btn-sm">Today</Link>}
        <Link href={`/meetings?month=${addMonths(month, 1)}`} className="btn-secondary btn-sm px-2.5" aria-label="Next month">›</Link>
      </div>

      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-success" aria-hidden />Booked by Yung</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-ink-soft/60" aria-hidden />Outside Yung</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm border border-line" aria-hidden /><s>Cancelled</s></span>
      </div>

      <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-(--shadow-card)">
        <div className="grid grid-cols-7 border-b border-line bg-canvas text-center text-xs font-semibold text-ink-soft" aria-hidden>
          {WEEKDAYS.map((d) => <div key={d} className="py-2">{d}</div>)}
        </div>
        <ol className="grid grid-cols-7" aria-label={`${monthTitle(month)} calendar`}>
          {weeks.flat().map((d, i) => {
            const ms = days.get(d) ?? []
            const live = ms.filter((m) => m.status === 'booked')
            const other = !d.startsWith(month)
            const isToday = d === today
            const label = `${fullDay(d)}: ${live.length ? `${live.length} ${live.length === 1 ? 'meeting' : 'meetings'}` : 'no meetings'}`
            return (
              <li key={d} className={`min-h-16 border-line md:min-h-28 ${i % 7 ? 'border-l' : ''} ${i >= 7 ? 'border-t' : ''} ${other ? 'bg-canvas/60' : ''}`}>
                <Link href={`/meetings?date=${d}`} aria-label={label}
                  className="group flex h-full flex-col gap-1 p-1 hover:bg-canvas focus-visible:bg-canvas md:p-1.5">
                  <span className={`inline-flex size-6 items-center justify-center self-start rounded-full text-xs tabular-nums md:text-sm ${isToday ? 'bg-brand font-semibold text-white' : other ? 'text-ink-soft/70' : 'font-medium'}`}>
                    {Number(d.slice(8))}
                  </span>
                  {/* Phones: one dot per meeting (up to 4), tap the day for details. */}
                  {ms.length > 0 && (
                    <span className="flex flex-wrap gap-0.5 md:hidden" aria-hidden>
                      {ms.slice(0, 4).map((m) => <span key={m.id} className={`size-1.5 rounded-full ${dotTone(m, emails)}`} />)}
                      {ms.length > 4 && <span className="text-[10px] leading-none text-ink-soft">+{ms.length - 4}</span>}
                    </span>
                  )}
                  {/* Larger screens: time + name chips, like a wall calendar. */}
                  <span className="hidden min-w-0 flex-col gap-0.5 md:flex" aria-hidden>
                    {ms.slice(0, MAX_CHIPS).map((m) => (
                      <span key={m.id} className={`truncate rounded px-1.5 py-0.5 text-xs ${chipTone(m, emails)}`} title={`${time(m.start_at, tz)} ${m.invitee_name || 'Someone'}${m.event_name ? ` · ${m.event_name}` : ''}`}>
                        <span className="tabular-nums font-medium">{time(m.start_at, tz)}</span> {m.invitee_name || 'Someone'}
                      </span>
                    ))}
                    {ms.length > MAX_CHIPS && <span className="px-1.5 text-xs font-medium text-ink-soft group-hover:text-ink">+{ms.length - MAX_CHIPS} more</span>}
                  </span>
                </Link>
              </li>
            )
          })}
        </ol>
      </div>
      <p className="hint mt-2">Pick a day to see its meetings in full: join link, answers and outcome.</p>
    </>
  )
}

function chipTone(m: Meeting, yungEmails: Set<string>) {
  if (m.status === 'cancelled') return 'border border-line text-ink-soft line-through'
  return bookedByYung(m, yungEmails) ? 'bg-success-soft text-success border-l-2 border-success' : 'bg-canvas text-ink border-l-2 border-ink-soft/50'
}

function dotTone(m: Meeting, yungEmails: Set<string>) {
  if (m.status === 'cancelled') return 'border border-ink-soft/60'
  return bookedByYung(m, yungEmails) ? 'bg-success' : 'bg-ink-soft/60'
}
