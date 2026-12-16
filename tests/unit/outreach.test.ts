// Outreach tracker maths.  Tags: OUTREACH
import { describe, expect, it } from 'vitest'
import { aggregate, buildAlerts, dayData, periodRange, scoreId, shiftPeriod, sumLogs, workdaysBetween, type OutreachId, type OutreachLog } from '@/lib/outreach/metrics'

const id = (n: number, extra: Partial<OutreachId> = {}): OutreachId => ({
  id: `id${n}`, code: `ATM-0${n}`, person: `P${n}`, profile_url: '', login_email: '', password_location: '', market: 'UK', niche: 'AI',
  saved_search: '', daily_target: 15, notes: '', status: 'active', status_since: '2026-10-01', created_at: '', ...extra,
})
const log = (oid: string, date: string, n: Partial<OutreachLog> = {}): OutreachLog => ({
  id: `${oid}-${date}`, outreach_id: oid, log_date: date, notes: '', logged_by: 'u', updated_at: '',
  sent: 10, accepted: 3, messages: 3, replies: 1, positive: 1, followups: 0, comments: 0, ...n,
})

describe('outreach metrics', () => {
  it('sums logs', () => {
    expect(sumLogs([{ sent: 2, replies: 1 }, { sent: 3 }])).toMatchObject({ sent: 5, replies: 1, accepted: 0 })
  })

  it('counts working days between dates (Mon 2026-10-26 → Thu 2026-10-29 = Tue, Wed)', () => {
    expect(workdaysBetween('2026-10-26', '2026-10-29')).toBe(2)
    expect(workdaysBetween('2026-10-23', '2026-10-26')).toBe(0) // Fri → Mon: only a weekend between
  })

  it('builds the day picture from live IDs', () => {
    const ids = [id(1), id(2), id(3, { status: 'banned' })]
    const d = dayData(ids, [log('id1', '2026-10-28')], '2026-10-28')
    expect(d.live).toHaveLength(2)
    expect(d.logged).toBe(1)
    expect(d.target).toBe(30)
    expect(d.tot.sent).toBe(10)
  })

  it('flags quiet IDs, LinkedIn warnings and paused IDs', () => {
    const ids = [id(1), id(2), id(3, { status: 'restricted' }), id(4, { status: 'logged_out' })]
    const logs = [log('id2', '2026-10-28', { notes: 'LinkedIn warning' })]
    const last = new Map([['id1', '2026-10-23']]) // Fri; Mon + Tue missed by Wed 28th
    const alerts = buildAlerts(ids, logs, '2026-10-28', last)
    expect(alerts.map((a) => [a.code, a.tone])).toEqual([['ATM-01', 'danger'], ['ATM-02', 'warn'], ['ATM-03', 'warn'], ['ATM-04', 'warn']])
    expect(alerts[3]?.text).toMatch(/not logged in/)
    expect(dayData(ids, logs, '2026-10-28').live).toHaveLength(2) // paused IDs drop out of the target
  })

  it('works out periods and steps between them', () => {
    expect(periodRange('week', '2026-10-28', '2026-10-28')).toMatchObject({ from: '2026-10-26', to: '2026-10-28', pFrom: '2026-10-19', pTo: '2026-10-25' })
    expect(periodRange('month', '2026-10-28', '2026-10-28')).toMatchObject({ from: '2026-10-01', pFrom: '2026-09-01', pTo: '2026-09-30' })
    expect(periodRange('day', '2026-10-26', '2026-10-28').pFrom).toBe('2026-10-23') // Monday compares with Friday
    expect(shiftPeriod('week', '2026-10-28', -1, '2026-10-28')).toBe('2026-10-25')
    expect(shiftPeriod('month', '2026-10-28', 1, '2026-10-28')).toBe('2026-10-28') // never past today
  })

  it('scores IDs and needs enough data', () => {
    const cur = aggregate([log('id1', '2026-10-27', { sent: 30, accepted: 15, messages: 15, replies: 5, positive: 2 })], '2026-10-26', '2026-10-28').per.get('id1')
    const prev = aggregate([log('id1', '2026-10-20', { sent: 30, accepted: 6 })], '2026-10-19', '2026-10-25').per.get('id1')
    const s = scoreId(cur, prev, 3, 20)!
    expect(s.acc).toBe(0.5)
    expect(s.dAcc).toBeCloseTo(0.3)
    expect(s.tag[0]).toBe('Rising star')
    expect(scoreId({ ...cur!, sent: 4 }, prev, 3, 20)).toBeNull()
  })
})
