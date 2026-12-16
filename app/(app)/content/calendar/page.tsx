// Content → Calendar: every post across everyone on a month or week calendar
// (due date, or the day it went out), who is short of their weekly target,
// and what's overdue or undated. Filters: All / In-house / Clients.
// Topics are typed by our admins or written by Claude; shown as plain text.
// Tags: CONTENT SEC-XSS UX-RESPONSIVE UX-A11Y
import type { Metadata } from 'next'
import { HoverLink as Link } from '@/components/ui/hover-link'
import { requireContext } from '@/lib/auth/context'
import { loadPeople, loadPosts } from '@/lib/content/load'
import { planGaps, postDay, postsByDay, STAGE_CHIP, STAGE_DOT, type PlanGap } from '@/lib/content/calendar'
import { KIND_LABEL, STAGE_LABEL, STAGES, weekOf, type ContentPerson, type ContentPost, type Kind } from '@/lib/content/types'
import { addDays, dateInZone, formatDate } from '@/lib/dates'
import { MONTH_RE, WEEKDAYS, addMonths, monthGrid, monthTitle } from '@/lib/meetings/month'
import { EmptyState } from '@/components/ui/states'
import { Pill } from '../../leads/ui'

export const metadata: Metadata = { title: 'Calendar · Content' }

const MAX_CHIPS = 3
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
type View = 'month' | 'week'
type Filter = 'all' | Kind

const fullDay = (d: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${d}T00:00:00Z`))
const firstName = (name: string) => name.split(/\s+/)[0] ?? name

export default async function ContentCalendar({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireContext(['admin'])
  const sp = await searchParams
  const org = ctx.organization.id
  const tz = ctx.organization.timezone
  const today = dateInZone(tz)
  const view: View = sp.view === 'week' ? 'week' : 'month'
  const filter: Filter = sp.kind === 'inhouse' || sp.kind === 'client' ? sp.kind : 'all'
  const month = sp.month && MONTH_RE.test(sp.month) ? sp.month : (sp.date && DATE_RE.test(sp.date) ? sp.date.slice(0, 7) : today.slice(0, 7))
  // The day the week view shows (and the month view hands over when switching).
  const anchor = sp.date && DATE_RE.test(sp.date) ? sp.date : today.startsWith(month) ? today : `${month}-01`
  const kindQ: Record<string, string> = filter !== 'all' ? { kind: filter } : {}

  const [allPeople, allPosts] = await Promise.all([loadPeople(org), loadPosts(org)])
  const people = filter === 'all' ? allPeople : allPeople.filter((p) => p.kind === filter)
  const ids = new Set(people.map((p) => p.id))
  const posts = allPosts.filter((p) => ids.has(p.person_id))
  const byId = new Map(people.map((p) => [p.id, p]))
  const days = postsByDay(posts, tz)

  const href = (q: Record<string, string>) => {
    const p = new URLSearchParams({ view, ...kindQ, ...q })
    return `/content/calendar?${p}`
  }

  const thisWeek = weekOf(today)
  const nextWeek = weekOf(addDays(thisWeek.from, 7))
  const shownWeek = weekOf(anchor)
  const gapWeeks = view === 'week'
    ? [{ label: shownWeek.from === thisWeek.from ? 'This week' : `Week of ${formatDate(shownWeek.from)}`, ...shownWeek }]
    : [{ label: 'This week', ...thisWeek }, { label: 'Next week', ...nextWeek }]
  const gaps = gapWeeks.map((w) => ({ ...w, gaps: planGaps(people, posts, w.from, w.to, tz) }))
  const overdue = posts.filter((p) => p.stage !== 'posted' && p.due_date !== null && p.due_date < today)
  const undated = posts.filter((p) => p.stage !== 'posted' && !postDay(p, tz))

  if (allPeople.length === 0) {
    return <EmptyState title="Nobody in Content yet.">Add your team under In-house and your clients under Clients.</EmptyState>
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-line p-0.5" role="group" aria-label="Calendar view">
          {(['month', 'week'] as const).map((v) => (
            <Link key={v} href={`/content/calendar?${new URLSearchParams({ view: v, ...kindQ, ...(v === 'week' ? { date: anchor } : { month: anchor.slice(0, 7) }) })}`}
              aria-current={view === v ? 'page' : undefined}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === v ? 'bg-ink text-surface' : 'text-ink-soft hover:text-ink'}`}>
              {v === 'month' ? 'Month' : 'Week'}
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {(['all', 'inhouse', 'client'] as const).map((k) => (
            <Link key={k} href={`/content/calendar?${new URLSearchParams({ view, ...(k !== 'all' ? { kind: k } : {}), ...(view === 'week' ? { date: anchor } : { month }) })}`}
              aria-current={filter === k ? 'true' : undefined}
              className={`inline-flex min-h-9 items-center rounded-full border px-3.5 text-[13px] font-medium md:min-h-8 ${filter === k ? 'border-ink bg-ink text-surface' : 'border-line bg-surface text-ink-soft hover:text-ink'}`}>
              {k === 'all' ? 'Everyone' : KIND_LABEL[k]}
            </Link>
          ))}
        </div>
      </div>

      <PlanCheck weeks={gaps} />

      {view === 'month'
        ? <MonthGrid month={month} today={today} days={days} byId={byId} href={href} kindQ={kindQ} />
        : <WeekList from={shownWeek.from} today={today} days={days} byId={byId} href={href} />}

      <div className="mb-2 mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
        {STAGES.filter((s) => s !== 'design').map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5"><span className={`size-2.5 rounded-sm ${STAGE_DOT[s]}`} aria-hidden />{s === 'writing' ? 'Writing / Design' : STAGE_LABEL[s]}</span>
        ))}
      </div>

      {(overdue.length > 0 || undated.length > 0) && (
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {overdue.length > 0 && <PostList title={`Overdue (${overdue.length})`} posts={overdue} byId={byId} danger />}
          {undated.length > 0 && <PostList title={`No date yet (${undated.length})`} posts={undated} byId={byId} hint="Give these a due date on the person’s board so they show on the calendar." />}
        </div>
      )}
    </>
  )
}

function PlanCheck({ weeks }: { weeks: { label: string; from: string; to: string; gaps: PlanGap[] }[] }) {
  const any = weeks.some((w) => w.gaps.length > 0)
  if (!any) {
    return <p role="status" className="card mb-4 py-3 text-sm"><span aria-hidden>✓ </span>Everyone has enough posts planned for {weeks.map((w) => w.label.toLowerCase()).join(' and ')}.</p>
  }
  return (
    <section aria-label="Behind plan" className="card mb-4 space-y-3 py-3">
      {weeks.filter((w) => w.gaps.length > 0).map((w) => (
        <div key={w.from}>
          <h2 className="mb-1.5 text-sm font-semibold">Behind plan · {w.label} <span className="font-normal text-ink-soft">({formatDate(w.from)} – {formatDate(w.to)})</span></h2>
          <ul className="flex flex-wrap gap-2">
            {w.gaps.map((g) => (
              <li key={g.person.id}>
                <Link href={`/content/p/${g.person.id}`} className="inline-flex items-center gap-2 rounded-lg border border-warn-line bg-warn-soft px-2.5 py-1.5 text-sm hover:opacity-90">
                  <span className="font-medium">{g.person.name}</span>
                  <span className="tabular-nums text-ink-soft">{g.planned} of {g.target} planned</span>
                  <span className="font-semibold text-warn">{g.short} short</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="hint">Open a person and press <i>Suggest ideas</i> to fill the gap; ideas land on the next 7 days.</p>
    </section>
  )
}

type DayMap = Map<string, ContentPost[]>
type People = Map<string, ContentPerson>

function MonthGrid({ month, today, days, byId, href, kindQ }: { month: string; today: string; days: DayMap; byId: People; href: (q: Record<string, string>) => string; kindQ: Record<string, string> }) {
  const weeks = monthGrid(month)
  const inMonth = [...days.entries()].filter(([d]) => d.startsWith(month)).reduce((n, [, l]) => n + l.length, 0)
  const thisMonth = today.slice(0, 7)
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Link href={href({ month: addMonths(month, -1) })} className="btn-secondary btn-sm px-2.5" aria-label="Previous month">‹</Link>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-semibold tracking-[-0.02em]">{monthTitle(month)}</h2>
          <p className="muted">{inMonth} {inMonth === 1 ? 'post' : 'posts'} on the calendar</p>
        </div>
        {month !== thisMonth && <Link href={href({ month: thisMonth })} className="btn-secondary btn-sm">Today</Link>}
        <Link href={href({ month: addMonths(month, 1) })} className="btn-secondary btn-sm px-2.5" aria-label="Next month">›</Link>
      </div>
      <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-(--shadow-card)">
        <div className="grid grid-cols-7 border-b border-line bg-canvas text-center text-xs font-semibold text-ink-soft" aria-hidden>
          {WEEKDAYS.map((d) => <div key={d} className="py-2">{d}</div>)}
        </div>
        <ol className="grid grid-cols-7" aria-label={`${monthTitle(month)} content calendar`}>
          {weeks.flat().map((d, i) => {
            const list = days.get(d) ?? []
            const other = !d.startsWith(month)
            const label = `${fullDay(d)}: ${list.length ? `${list.length} ${list.length === 1 ? 'post' : 'posts'}` : 'no posts'}. Open the week.`
            return (
              <li key={d} className={`min-h-16 border-line md:min-h-28 ${i % 7 ? 'border-l' : ''} ${i >= 7 ? 'border-t' : ''} ${other ? 'bg-canvas/60' : ''}`}>
                <Link href={`/content/calendar?${new URLSearchParams({ view: 'week', date: d, ...kindQ })}`}
                  aria-label={label} className="group flex h-full flex-col gap-1 p-1 hover:bg-canvas focus-visible:bg-canvas md:p-1.5">
                  <span className={`inline-flex size-6 items-center justify-center self-start rounded-full text-xs tabular-nums md:text-sm ${d === today ? 'bg-brand font-semibold text-white' : other ? 'text-ink-soft/70' : 'font-medium'}`}>
                    {Number(d.slice(8))}
                  </span>
                  {list.length > 0 && (
                    <span className="flex flex-wrap gap-0.5 md:hidden" aria-hidden>
                      {list.slice(0, 4).map((p) => <span key={p.id} className={`size-1.5 rounded-full ${STAGE_DOT[p.stage]}`} />)}
                      {list.length > 4 && <span className="text-[10px] leading-none text-ink-soft">+{list.length - 4}</span>}
                    </span>
                  )}
                  <span className="hidden min-w-0 flex-col gap-0.5 md:flex" aria-hidden>
                    {list.slice(0, MAX_CHIPS).map((p) => {
                      const who = byId.get(p.person_id)
                      return (
                        <span key={p.id} className={`truncate rounded px-1.5 py-0.5 text-xs ${STAGE_CHIP[p.stage]}`} title={`${who?.name ?? '—'} · ${p.topic} (${STAGE_LABEL[p.stage]})`}>
                          <span className="font-medium">{who ? firstName(who.name) : '—'}</span> {p.topic}
                        </span>
                      )
                    })}
                    {list.length > MAX_CHIPS && <span className="px-1.5 text-xs font-medium text-ink-soft group-hover:text-ink">+{list.length - MAX_CHIPS} more</span>}
                  </span>
                </Link>
              </li>
            )
          })}
        </ol>
      </div>
      <p className="hint mt-2">Pick a day to see that week in full.</p>
    </>
  )
}

function WeekList({ from, today, days, byId, href }: { from: string; today: string; days: DayMap; byId: People; href: (q: Record<string, string>) => string }) {
  const week = Array.from({ length: 7 }, (_, i) => addDays(from, i))
  const thisWeekFrom = weekOf(today).from
  const total = week.reduce((n, d) => n + (days.get(d)?.length ?? 0), 0)
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Link href={href({ date: addDays(from, -7) })} className="btn-secondary btn-sm px-2.5" aria-label="Previous week">‹</Link>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-semibold tracking-[-0.02em]">{formatDate(from)} – {formatDate(addDays(from, 6))}</h2>
          <p className="muted">{total} {total === 1 ? 'post' : 'posts'} this week</p>
        </div>
        {from !== thisWeekFrom && <Link href={href({ date: today })} className="btn-secondary btn-sm">Today</Link>}
        <Link href={href({ date: addDays(from, 7) })} className="btn-secondary btn-sm px-2.5" aria-label="Next week">›</Link>
      </div>
      <ol className="space-y-2">
        {week.map((d) => {
          const list = days.get(d) ?? []
          return (
            <li key={d} className={`card py-3 ${d === today ? 'border-brand/50' : ''}`}>
              <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
                {fullDay(d)} {d === today && <Pill tone="info">Today</Pill>}
                <span className="ml-auto text-xs font-normal tabular-nums text-ink-soft">{list.length || ''}</span>
              </h3>
              {list.length === 0
                ? <p className="text-xs text-ink-soft">Nothing planned.</p>
                : (
                  <ul className="space-y-1.5">
                    {list.map((p) => {
                      const who = byId.get(p.person_id)
                      return (
                        <li key={p.id}>
                          <Link href={`/content/p/${p.person_id}`} className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-2 py-1.5 text-sm hover:opacity-90 ${STAGE_CHIP[p.stage]}`}>
                            <span className="font-semibold">{who?.name ?? '—'}</span>
                            <span className="min-w-0 flex-1 break-words text-ink">{p.topic}</span>
                            <span className="text-xs">{STAGE_LABEL[p.stage]}{p.draft ? ' · text ready' : ''}</span>
                          </Link>
                        </li>
                      )
                    })}
                  </ul>
                )}
            </li>
          )
        })}
      </ol>
    </>
  )
}

function PostList({ title, posts, byId, danger, hint }: { title: string; posts: ContentPost[]; byId: People; danger?: boolean; hint?: string }) {
  return (
    <section aria-label={title}>
      <h2 className="h2 mb-2">{title}</h2>
      {hint && <p className="hint mb-2">{hint}</p>}
      <ul className="space-y-1.5">
        {posts.slice(0, 30).map((p) => {
          const who = byId.get(p.person_id)
          return (
            <li key={p.id}>
              <Link href={`/content/p/${p.person_id}`} className="card flex flex-wrap items-center gap-x-2 gap-y-1 py-2.5 text-sm hover:bg-canvas">
                <span className="font-medium">{who?.name ?? '—'}</span>
                <span className="min-w-0 flex-1 break-words text-ink-soft">{p.topic}</span>
                {danger && p.due_date ? <Pill tone="danger">Due {formatDate(p.due_date)}</Pill> : <Pill tone="neutral">{STAGE_LABEL[p.stage]}</Pill>}
              </Link>
            </li>
          )
        })}
      </ul>
      {posts.length > 30 && <p className="hint mt-2">And {posts.length - 30} more.</p>}
    </section>
  )
}
