// Content calendar maths (pure, unit-tested): which day a post sits on, and
// who has fewer posts planned in a week than their posts-per-week target.
// Days are 'YYYY-MM-DD' in the org's time zone; weeks run Monday–Sunday.
// Tags: CONTENT
import { dateInZone } from '@/lib/dates'
import type { ContentPerson, ContentPost, Stage } from '@/lib/content/types'

/** A posted post sits on the day it went out; any other on its due date (or nowhere). */
export function postDay(p: Pick<ContentPost, 'stage' | 'due_date' | 'posted_at'>, tz: string): string | null {
  if (p.stage === 'posted' && p.posted_at) return dateInZone(tz, new Date(p.posted_at))
  return p.due_date
}

export function postsByDay<T extends Pick<ContentPost, 'stage' | 'due_date' | 'posted_at'>>(posts: T[], tz: string) {
  const days = new Map<string, T[]>()
  for (const p of posts) {
    const d = postDay(p, tz)
    if (!d) continue
    const list = days.get(d)
    if (list) list.push(p)
    else days.set(d, [p])
  }
  return days
}

export type PlanGap = { person: Pick<ContentPerson, 'id' | 'name' | 'kind'>; planned: number; target: number; short: number }

/** Active people with fewer posts on the calendar in [from, to] than their weekly target. */
export function planGaps(
  people: Pick<ContentPerson, 'id' | 'name' | 'kind' | 'status' | 'posts_per_week'>[],
  posts: Pick<ContentPost, 'person_id' | 'stage' | 'due_date' | 'posted_at'>[],
  from: string, to: string, tz: string,
): PlanGap[] {
  const planned = new Map<string, number>()
  for (const p of posts) {
    const d = postDay(p, tz)
    if (d && d >= from && d <= to) planned.set(p.person_id, (planned.get(p.person_id) ?? 0) + 1)
  }
  return people
    .filter((p) => p.status === 'active' && p.posts_per_week > 0)
    .map((p) => {
      const n = planned.get(p.id) ?? 0
      return { person: { id: p.id, name: p.name, kind: p.kind }, planned: n, target: p.posts_per_week, short: Math.max(0, p.posts_per_week - n) }
    })
    .filter((g) => g.short > 0)
    .sort((a, b) => b.short - a.short || a.person.name.localeCompare(b.person.name))
}

/** Calendar chip colours per stage (colour is never the only signal: the stage is in the title). */
export const STAGE_CHIP: Record<Stage, string> = {
  idea: 'bg-canvas text-ink-soft border-l-2 border-ink-soft/40',
  writing: 'bg-info-soft text-info border-l-2 border-info',
  design: 'bg-info-soft text-info border-l-2 border-info',
  review: 'bg-warn-soft text-warn border-l-2 border-warn',
  scheduled: 'bg-brand/10 text-brand border-l-2 border-brand',
  posted: 'bg-success-soft text-success border-l-2 border-success',
}
export const STAGE_DOT: Record<Stage, string> = {
  idea: 'bg-ink-soft/50', writing: 'bg-info', design: 'bg-info', review: 'bg-warn', scheduled: 'bg-brand', posted: 'bg-success',
}
