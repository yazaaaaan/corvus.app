// Content calendar: where posts sit and who is behind plan.  Tags: CONTENT
import { describe, expect, it } from 'vitest'
import { planGaps, postDay, postsByDay } from '@/lib/content/calendar'

const TZ = 'Asia/Kolkata'

describe('postDay', () => {
  it('uses the posted day (org time zone) for posted posts, else the due date', () => {
    // 20:00 UTC on the 9th is 01:30 on the 10th in India.
    expect(postDay({ stage: 'posted', due_date: '2026-11-05', posted_at: '2026-11-09T20:00:00Z' }, TZ)).toBe('2026-11-10')
    expect(postDay({ stage: 'writing', due_date: '2026-11-12', posted_at: null }, TZ)).toBe('2026-11-12')
    expect(postDay({ stage: 'idea', due_date: null, posted_at: null }, TZ)).toBeNull()
  })
  it('groups posts by day and skips undated ones', () => {
    const days = postsByDay([
      { id: 'a', stage: 'idea' as const, due_date: '2026-11-12', posted_at: null },
      { id: 'b', stage: 'review' as const, due_date: '2026-11-12', posted_at: null },
      { id: 'c', stage: 'idea' as const, due_date: null, posted_at: null },
    ], TZ)
    expect(days.get('2026-11-12')?.map((p) => p.id)).toEqual(['a', 'b'])
    expect(days.size).toBe(1)
  })
})

describe('planGaps', () => {
  const people = [
    { id: 'p1', name: 'Asha', kind: 'client' as const, status: 'active' as const, posts_per_week: 3 },
    { id: 'p2', name: 'Ben', kind: 'inhouse' as const, status: 'active' as const, posts_per_week: 1 },
    { id: 'p3', name: 'Cara', kind: 'client' as const, status: 'paused' as const, posts_per_week: 5 },
    { id: 'p4', name: 'Dev', kind: 'client' as const, status: 'active' as const, posts_per_week: 0 },
  ]
  const posts = [
    { person_id: 'p1', stage: 'idea' as const, due_date: '2026-11-10', posted_at: null },
    { person_id: 'p2', stage: 'posted' as const, due_date: null, posted_at: '2026-11-11T06:00:00Z' },
    { person_id: 'p1', stage: 'idea' as const, due_date: '2026-11-20', posted_at: null }, // next week: not counted
  ]
  it('lists only active people short of target in the week, most short first', () => {
    expect(planGaps(people, posts, '2026-11-09', '2026-11-15', TZ)).toEqual([
      { person: { id: 'p1', name: 'Asha', kind: 'client' }, planned: 1, target: 3, short: 2 },
    ])
  })
})
