// Outreach tracker: who can manage IDs, who can log, and the input rules.
// Tags: SEC-AUTHZ SEC-INPUT
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, expectCode, type Db } from './harness'

let db: Db
let s: Awaited<ReturnType<Db['seedOrg']>>
type OutreachId = { id: string; code: string; status: string; daily_target: number; person: string }
type Log = { id: string; sent: number; positive: number; logged_by: string }

const today = () => new Date().toISOString().slice(0, 10)

function saveId(who: Parameters<Db['as']>[0], person: string, id: string | null = null, target = 15) {
  return db.as<OutreachId>(who,
    `select * from public.save_outreach_id($1, $2, $3, 'https://linkedin.com/in/x', 'x@mail.test', 'Bitwarden', 'UK', 'AI', '', $4, '')`,
    [s.orgId, id, person, target]).then((r) => r[0])
}
function saveLog(who: Parameters<Db['as']>[0], id: string, date: string, n: { sent?: number; replies?: number; positive?: number } = {}) {
  return db.as<Log>(who, `select * from public.save_outreach_log($1, $2, $3, 3, 3, $4, $5, 1, 0, 'ok')`,
    [id, date, n.sent ?? 12, n.replies ?? 2, n.positive ?? 1]).then((r) => r[0])
}

beforeAll(async () => {
  db = await createDb()
  s = await db.seedOrg('Outreach Co', 'UTC')
}, 60_000)

describe('outreach IDs', () => {
  it('admins add IDs with sequential codes', async () => {
    const a = await saveId(s.admin, 'Kinza')
    const b = await saveId(s.admin, 'Jaya')
    expect(a.code).toBe('ATM-01')
    expect(b.code).toBe('ATM-02')
    expect(a.status).toBe('active')
  })

  it('only admins add, edit or change status', async () => {
    const a = await saveId(s.admin, 'Aditya')
    await expectCode(saveId(s.member, 'Nope'), 'OT403')
    await expectCode(saveId(s.reviewer, 'Nope'), 'OT403')
    await expectCode(saveId(s.member, 'Renamed', a.id), 'OT403')
    await expectCode(db.as(s.member, `select public.set_outreach_status($1, 'banned')`, [a.id]), 'OT403')
    const [r] = await db.as<OutreachId>(s.admin, `select * from public.set_outreach_status($1, 'restricted')`, [a.id])
    expect(r.status).toBe('restricted')
    const [out] = await db.as<OutreachId>(s.admin, `select * from public.set_outreach_status($1, 'logged_out')`, [a.id])
    expect(out.status).toBe('logged_out')
    await expectCode(db.as(s.admin, `select public.set_outreach_status($1, 'deleted')`, [a.id]), 'OT422')
  })

  it('admins edit an ID in place', async () => {
    const a = await saveId(s.admin, 'Rishabh')
    const b = await saveId(s.admin, 'Rishabh K', a.id, 20)
    expect(b.code).toBe(a.code)
    expect(b.person).toBe('Rishabh K')
    expect(b.daily_target).toBe(20)
  })

  it('rejects bad input', async () => {
    await expectCode(db.as(s.admin, `select public.save_outreach_id($1, null, 'X', 'http://insecure', '', '', 'UK', 'AI', '', 10, '')`, [s.orgId]), 'OT422')
    await expectCode(saveId(s.admin, 'X', null, 5000), 'OT422')
    await expectCode(saveId(s.admin, '  '), 'OT422')
  })

  it('every member can read; no direct writes', async () => {
    const seen = await db.as<{ id: string }>(s.member, `select id from public.outreach_ids`)
    expect(seen.length).toBeGreaterThan(0)
    await expect(db.as(s.admin, `insert into public.outreach_ids (organization_id, code, person, market, niche, created_by) values ($1, 'ATM-99', 'x', 'UK', 'AI', $2)`,
      [s.orgId, s.admin.id])).rejects.toThrow()
    await expect(db.as(s.member, `update public.outreach_logs set sent = 999`)).rejects.toThrow()
  })

  it('other organizations see nothing', async () => {
    const other = await db.seedOrg('Elsewhere', 'UTC')
    const seen = await db.as(other.admin, `select id from public.outreach_ids`)
    expect(seen).toEqual([])
    const [a] = await db.as<OutreachId>(s.admin, `select * from public.outreach_ids limit 1`)
    await expectCode(saveLog(other.member, a.id, today()), 'OT404')
  })
})

describe('outreach logs', () => {
  it('any member logs; saving again replaces the day', async () => {
    const a = await saveId(s.admin, 'Saba')
    const first = await saveLog(s.member, a.id, today(), { sent: 10 })
    expect(first.logged_by).toBe(s.member.id)
    const second = await saveLog(s.member2, a.id, today(), { sent: 14 })
    expect(second.id).toBe(first.id)
    expect(second.sent).toBe(14)
    expect(second.logged_by).toBe(s.member2.id)
  })

  it('past days can be logged, future days cannot', async () => {
    const a = await saveId(s.admin, 'Laiba')
    const past = new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10)
    const future = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10)
    expect((await saveLog(s.member, a.id, past)).sent).toBe(12)
    await expectCode(saveLog(s.member, a.id, future), 'OT422')
  })

  it('positive replies cannot exceed replies; numbers stay in range', async () => {
    const a = await saveId(s.admin, 'Hanifa')
    await expectCode(saveLog(s.member, a.id, today(), { replies: 1, positive: 2 }), 'OT422')
    await expectCode(saveLog(s.member, a.id, today(), { sent: -1 }), 'OT422')
    await expectCode(saveLog(s.member, a.id, today(), { sent: 1001 }), 'OT422')
  })

  it('whoever saved a log, or an admin, can remove it', async () => {
    const a = await saveId(s.admin, 'Mahnoor')
    const del = (who: Parameters<Db['as']>[0]) => db.as(who, `select public.delete_outreach_log($1, $2)`, [a.id, today()])
    const count = async () => (await db.as(s.admin, `select id from public.outreach_logs where outreach_id = $1`, [a.id])).length
    await saveLog(s.member, a.id, today())
    await expectCode(del(s.member2), 'OT403')
    await del(s.member)
    expect(await count()).toBe(0)
    await expectCode(del(s.member), 'OT404')
    await saveLog(s.member2, a.id, today())
    await del(s.admin)
    expect(await count()).toBe(0)
    const other = await db.seedOrg('Elsewhere 2', 'UTC')
    await saveLog(s.member, a.id, today())
    await expectCode(db.as(other.admin, `select public.delete_outreach_log($1, $2)`, [a.id, today()]), 'OT404')
    await expect(db.as('anon', `select public.delete_outreach_log($1, $2)`, [a.id, today()])).rejects.toThrow()
  })

  it('anonymous users cannot read or log', async () => {
    await expect(db.as('anon', `select * from public.outreach_logs`)).rejects.toThrow()
    const [a] = await db.as<OutreachId>(s.admin, `select * from public.outreach_ids limit 1`)
    await expect(db.as('anon', `select public.save_outreach_log($1, current_date, 1, 0, 0, 0, 0, 0, 0, '')`, [a.id])).rejects.toThrow()
  })
})
