// Daily log: every live ID for the day, log, edit or undo its numbers.  Tags: OUTREACH
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { getMembers, nameMap } from '@/lib/data/members'
import { addDays, formatDate } from '@/lib/dates'
import { loadScoutDay } from '@/lib/linkedin/day'
import { loadIds, loadLogs, pickDate } from '@/lib/outreach/load'
import { dayData, type OutreachLog } from '@/lib/outreach/metrics'
import { EmptyState } from '@/components/ui/states'
import { Bar, Chip, DateBar } from '../ui'
import { LogBoard } from '../controls'
import { DaySummary, ScoutWho } from '../scout-day'

export const metadata: Metadata = { title: 'Daily log · Outreach tracker' }

type Filter = 'todo' | 'done' | 'all'

export default async function OutreachLogPage({ searchParams }: { searchParams: Promise<{ date?: string; f?: string; open?: string }> }) {
  const ctx = await requireContext()
  const org = ctx.organization.id
  const sp = await searchParams
  const { date, today } = pickDate(sp.date, ctx.organization.timezone)
  const filter: Filter = sp.f === 'done' || sp.f === 'all' ? sp.f : 'todo'
  const canSeeLeads = ctx.role === 'admin' || ctx.role === 'reviewer'
  const [ids, logs, members, who] = await Promise.all([loadIds(org), loadLogs(org, addDays(date, -30), date), getMembers(org),
    canSeeLeads ? loadScoutDay(org, date, ctx.organization.timezone) : Promise.resolve(new Map())])
  if (!ids.length) return <EmptyState title="No outreach IDs yet." action={ctx.role === 'admin' ? { href: '/outreach/ids', label: 'Add the first ID' } : undefined} />

  const d = dayData(ids, logs, date)
  const todo = d.rows.filter((i) => !d.by.has(i.id)).length
  const done = d.rows.length - todo
  const rows = d.rows.filter((i) => filter === 'all' || (filter === 'done' ? d.by.has(i.id) : !d.by.has(i.id)))
  // The latest earlier log per ID, shown as a hint in the log sheet.
  const previous: Record<string, OutreachLog> = {}
  for (const l of logs) if (l.log_date < date) previous[l.outreach_id] = l
  const href = (f: Filter) => `/outreach/log?${new URLSearchParams({ date, f })}`

  return (
    <>
      <DateBar base="/outreach/log" date={date} today={today} params={{ f: filter }} />
      <DaySummary dateLabel={formatDate(date)} logs={[...d.by.values()]} />
      {canSeeLeads && <ScoutWho by={who} ids={ids.map((i) => ({ id: i.id, person: i.person }))} />}
      <div className="mb-3 flex items-center gap-3">
        <Bar className="flex-1" value={d.rows.length ? (done / d.rows.length) * 100 : 0} />
        <span className="text-sm"><b>{done}</b> <span className="text-ink-soft">of {d.rows.length} logged</span></span>
      </div>
      <div className="mb-4 flex gap-1.5 overflow-x-auto">
        <Chip href={href('todo')} on={filter === 'todo'}>To log · {todo}</Chip>
        <Chip href={href('done')} on={filter === 'done'}>Done · {done}</Chip>
        <Chip href={href('all')} on={filter === 'all'}>All</Chip>
      </div>
      {!rows.length && (
        <EmptyState title={filter === 'todo' ? 'All logged for this day' : 'Nothing here yet'}>
          {filter === 'todo' ? 'Nice work. Check Home for the results.' : 'Pick “To log” to start.'}
        </EmptyState>
      )}
      <LogBoard
        date={date}
        rows={rows}
        order={d.rows}
        logs={Object.fromEntries(d.by)}
        previous={previous}
        names={Object.fromEntries(nameMap(members))}
        openId={sp.open}
        me={ctx.userId}
        isAdmin={ctx.role === 'admin'}
      />
    </>
  )
}
