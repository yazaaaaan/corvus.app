// Tags: FR-006 FR-011 RPT-TZ RPT-METRICS (PRD §17.1 unit tests)
import { describe, expect, it } from 'vitest'
import { availableActions, canTransition, nextActionHint } from '@/lib/tasks/transitions'
import { addDays, dateInZone, isOverdue, utcToZonedLocal, zonedLocalToUtc } from '@/lib/dates'
import { rate, summarize, EMPTY_METRICS } from '@/lib/reports/metrics'

const A = 'admin-id', R = 'rev-id', M = 'mem-id'

describe('state machine (PRD §7.2)', () => {
  it('matches the allowed transitions table', () => {
    expect(canTransition('draft', 'assign')).toBe(true)
    expect(canTransition('assigned', 'start')).toBe(true)
    expect(canTransition('assigned', 'submit')).toBe(true)
    expect(canTransition('in_progress', 'submit')).toBe(true)
    expect(canTransition('submitted', 'approve')).toBe(true)
    expect(canTransition('submitted', 'request_changes')).toBe(true)
    expect(canTransition('changes_requested', 'resume')).toBe(true)
    expect(canTransition('approved', 'reopen')).toBe(true)
    expect(canTransition('changes_requested', 'submit')).toBe(false)
    expect(canTransition('draft', 'approve')).toBe(false)
    expect(canTransition('approved', 'cancel')).toBe(false)
    expect(canTransition('cancelled', 'start')).toBe(false)
  })

  it('offers approval of your own work to admins only', () => {
    const own = { status: 'submitted' as const, assignee_id: R }
    expect(availableActions(own, { userId: R, role: 'reviewer' })).not.toContain('approve')
    expect(availableActions(own, { userId: A, role: 'admin' })).toContain('approve')
    const adminOwn = { status: 'submitted' as const, assignee_id: A }
    expect(availableActions(adminOwn, { userId: A, role: 'admin' })).toEqual(expect.arrayContaining(['approve', 'request_changes']))
    expect(nextActionHint(adminOwn, { userId: A, role: 'admin' })).toMatch(/approve/)
  })

  it('reviewers review and reopen, but cannot assign, edit or cancel', () => {
    const theirs = { status: 'submitted' as const, assignee_id: M }
    expect(availableActions(theirs, { userId: R, role: 'reviewer' })).toEqual(['approve', 'request_changes'])
    expect(availableActions({ status: 'approved', assignee_id: M }, { userId: R, role: 'reviewer' })).toEqual(['reopen'])
    expect(availableActions({ status: 'assigned', assignee_id: M }, { userId: R, role: 'reviewer' })).toEqual([])
    expect(nextActionHint(theirs, { userId: R, role: 'reviewer' })).toBe('Review: approve or request changes')
  })

  it('admins can delete cancelled tasks only', () => {
    expect(availableActions({ status: 'cancelled', assignee_id: M }, { userId: A, role: 'admin' })).toContain('delete')
    expect(availableActions({ status: 'approved', assignee_id: M }, { userId: A, role: 'admin' })).not.toContain('delete')
    expect(availableActions({ status: 'cancelled', assignee_id: M }, { userId: M, role: 'member' })).not.toContain('delete')
  })

  it('tasks removed at day close are read-only for everyone', () => {
    const archived = { status: 'approved' as const, assignee_id: M, archived_at: '2026-10-25T00:00:00Z' }
    expect(availableActions(archived, { userId: A, role: 'admin' })).toEqual([])
    expect(availableActions(archived, { userId: M, role: 'member' })).toEqual([])
  })

  it('members get only assignee actions', () => {
    const t = { status: 'assigned' as const, assignee_id: M }
    expect(availableActions(t, { userId: M, role: 'member' })).toEqual(['start', 'submit'])
    expect(availableActions({ status: 'submitted', assignee_id: 'x' }, { userId: M, role: 'member' })).toEqual([])
  })

  it('gives an obvious next action', () => {
    expect(nextActionHint({ status: 'changes_requested', assignee_id: M }, { userId: M, role: 'member' })).toMatch(/feedback/)
    expect(nextActionHint({ status: 'submitted', assignee_id: M }, { userId: A, role: 'admin' })).toMatch(/approve/)
  })
})

describe('timezone helpers (PRD §14.3)', () => {
  it('business date depends on org timezone, not UTC', () => {
    const at = new Date('2026-03-10T20:00:00Z')
    expect(dateInZone('UTC', at)).toBe('2026-03-10')
    expect(dateInZone('Asia/Kolkata', at)).toBe('2026-03-11') // 01:30 next day IST
    expect(dateInZone('America/Los_Angeles', at)).toBe('2026-03-10')
  })
  it('converts org-local deadlines to UTC and back', () => {
    expect(zonedLocalToUtc('2026-03-11T18:00', 'Asia/Kolkata')).toBe('2026-03-11T12:30:00.000Z')
    expect(utcToZonedLocal('2026-03-11T12:30:00.000Z', 'Asia/Kolkata')).toBe('2026-03-11T18:00')
  })
  it('handles DST transitions', () => {
    // US DST began 2026-03-08; 09:00 PDT = 16:00Z
    expect(zonedLocalToUtc('2026-03-09T09:00', 'America/Los_Angeles')).toBe('2026-03-09T16:00:00.000Z')
    expect(zonedLocalToUtc('2026-03-06T09:00', 'America/Los_Angeles')).toBe('2026-03-06T17:00:00.000Z')
  })
  it('date arithmetic crosses month/year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('overdue excludes submitted (reviewer backlog), approved, cancelled', () => {
    const now = new Date('2026-01-02T00:00:00Z')
    const due = '2026-01-01T00:00:00Z'
    expect(isOverdue({ due_at: due, status: 'in_progress' }, now)).toBe(true)
    expect(isOverdue({ due_at: due, status: 'submitted' }, now)).toBe(false)
    expect(isOverdue({ due_at: due, status: 'approved' }, now)).toBe(false)
    expect(isOverdue({ due_at: null, status: 'assigned' }, now)).toBe(false)
  })
})

describe('metrics presentation (PRD §14.2)', () => {
  it('always shows numerator and denominator', () => {
    expect(rate(3, 4).label).toBe('3/4 (75%)')
    expect(rate(0, 0)).toMatchObject({ percent: null, label: '0/0' })
  })
  it('submission rate counts submitted + approved', () => {
    const s = summarize({ ...EMPTY_METRICS, denominator: 10, approved: 4, submitted_pending: 3, approved_on_time: 2, with_deadline: 5 })
    expect(s.submission.label).toBe('7/10 (70%)')
    expect(s.approvalCompletion.label).toBe('4/10 (40%)')
    expect(s.onTimeApproval.label).toBe('2/5 (40%)')
  })
})
