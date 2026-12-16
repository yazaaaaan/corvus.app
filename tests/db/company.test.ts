// Company profile: one per company, saved by its admins, read by its admins
// and reviewers only.  Tags: LEADS SEC-RLS SEC-AUTHZ
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, expectCode, type Db } from './harness'

let db: Db
let a: Awaited<ReturnType<Db['seedOrg']>>
let b: Awaited<ReturnType<Db['seedOrg']>>

const save = (who: { id: string }, org: string, tagline = 'an agency', knowledge = 'We sell X.', url = 'https://cal.example/a') =>
  db.as(who, `select * from public.save_company_profile($1, $2, $3, $4)`, [org, tagline, knowledge, url])
const read = (who: { id: string }) => db.as<{ organization_id: string; knowledge: string }>(who, `select organization_id, knowledge from public.company_profiles`)

beforeAll(async () => {
  db = await createDb()
  a = await db.seedOrg('Alpha', 'UTC')
  b = await db.seedOrg('Beta', 'UTC')
}, 60_000)

describe('company profile', () => {
  it('only an admin saves it, for their own company', async () => {
    await expectCode(save(a.reviewer, a.orgId), 'OT403')
    await expectCode(save(a.member, a.orgId), 'OT403')
    await expectCode(save(a.admin, b.orgId), 'OT403')
    await expectCode(save(a.admin, a.orgId, 'x', 'y', 'http://insecure.example'), 'OT422')
    await expectCode(save(a.admin, a.orgId, 'x', 'y'.repeat(8001)), 'OT422')
    await save(a.admin, a.orgId)
    await save(a.admin, a.orgId, 'an agency', '  We sell Y.  ', '')
    await save(b.admin, b.orgId, 'b', 'Beta sells Z.')
    const [row] = await db.as<{ knowledge: string; booking_url: string }>(a.admin, `select knowledge, booking_url from public.company_profiles where organization_id = $1`, [a.orgId])
    expect(row).toEqual({ knowledge: 'We sell Y.', booking_url: '' })
  })

  it('admins and reviewers see only their own company; members see nothing; no direct writes', async () => {
    expect((await read(a.admin)).map((r) => r.organization_id)).toEqual([a.orgId])
    expect((await read(a.reviewer)).map((r) => r.organization_id)).toEqual([a.orgId])
    expect(await read(a.member)).toEqual([])
    await expect(db.as(a.admin, `update public.company_profiles set knowledge = 'hacked'`)).rejects.toThrow()
    await expect(db.as(a.admin, `insert into public.company_profiles (organization_id) values ($1)`, [b.orgId])).rejects.toThrow()
  })
})

describe('upgrading Atmors to multi-company', () => {
  it('keeps the owner, Calendly on the server token, and Scout’s company details', async () => {
    const owner = '11111111-1111-4111-8111-111111111111'
    const staff = '22222222-2222-4222-8222-222222222222'
    const up = await createDb({
      beforeMigration: async (file, pg) => {
        if (file !== '20261107000100_multi_company.sql') return
        await pg.query(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'yatharth@atmors.com', now()), ($2, 'staff@atmors.com', now())`, [owner, staff])
        const { rows: [o] } = await pg.query<{ id: string }>(`insert into public.organizations (name, timezone) values ('Atmors', 'Asia/Kolkata') returning id`)
        await pg.query(`insert into public.memberships (organization_id, user_id, role) values ($1, $2, 'admin'), ($1, $3, 'admin')`, [o.id, owner, staff])
        await pg.query(`insert into public.calendly_sync_state (organization_id, linked_by) values ($1, $2)`, [o.id, owner])
      },
    })
    const [org] = await up.sql<{ id: string; owner_id: string }>(`select id, owner_id from public.organizations`)
    expect(org.owner_id).toBe(owner)
    const [p] = await up.sql<{ tagline: string; knowledge: string; booking_url: string }>(`select tagline, knowledge, booking_url from public.company_profiles`)
    expect(p.tagline).toBe('a B2B growth agency')
    expect(p.booking_url).toBe('https://calendly.com/meet-atmors/20min')
    expect(p.knowledge).toMatch(/^Atmors \(atmors\.com\)/)
    expect(p.knowledge).toMatch(/Never state or guess any of these/)
    const linked = await up.as<{ token: string | null; uses_server_token: boolean }>('service_role', `select token, uses_server_token from public.calendly_linked_orgs()`)
    expect(linked).toEqual([{ token: null, uses_server_token: true }])
    // Only the owner manages people; the other admin doesn't.
    const can = async (id: string) => (await up.as<{ can: boolean }>({ id }, `select public.can_manage_team($1) as can`, [org.id]))[0].can
    expect([await can(owner), await can(staff)]).toEqual([true, false])
    // Sign-up migration: Atmors keeps AI.
    expect((await up.sql<{ ai_enabled: boolean }>(`select ai_enabled from public.organizations`))[0].ai_enabled).toBe(true)
    const admin = async (id: string) => (await up.as<{ yes: boolean }>({ id }, `select public.is_platform_admin() as yes`))[0].yes
    // Corvus: Ops' owner is no longer platform admin (20261216000300); the role
    // belongs to yazankhan@atmors.com, see platform-admin.test.ts.
    expect([await admin(owner), await admin(staff)]).toEqual([false, false])
    // AI usage migration: Atmors is the house company, with no limit, and Scout runs on the house key.
    const [ai] = await up.sql<{ ai_house: boolean; ai_monthly_limit: number | null }>(`select ai_house, ai_monthly_limit from public.organizations`)
    expect(ai).toEqual({ ai_house: true, ai_monthly_limit: null })
    const [{ r }] = await up.as<{ r: { route: string } }>({ id: owner }, `select public.ai_take($1, 'scout') as r`, [org.id])
    expect(r.route).toBe('house')
    // Billing migration: Atmors is on the house plan, with no seat limit.
    expect((await up.sql<{ plan: string }>(`select plan from public.organizations`))[0].plan).toBe('house')
    const [{ seats }] = await up.sql<{ seats: number | null }>(`select seats from app.plan_limits(app.effective_plan($1))`, [org.id])
    expect(seats).toBeNull()
  }, 60_000)
})
