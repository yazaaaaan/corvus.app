// Billing: trial, plans, seats and webhook-driven subscriptions.
// Tags: BILLING SEC-AUTHZ SEC-ABUSE
import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createDb, expectCode, type Db } from './harness'

let db: Db
let platform: Awaited<ReturnType<Db['seedOrg']>>

beforeAll(async () => {
  db = await createDb()
  platform = await db.seedOrg('Platform', 'UTC')
  await db.sql(`insert into app.platform_admins (user_id) values ($1)`, [platform.admin.id])
}, 60_000)

/** A company made through sign-up (starts on the trial). */
async function signupCompany(name: string) {
  const u = await db.createUser(`${randomUUID().slice(0, 8)}@${name.toLowerCase()}.test`)
  await db.as('service_role', `select public.record_signup($1, $2)`, [u.email, name])
  const [o] = await db.as<{ id: string; plan: string; trial_ends_at: string; ai_monthly_limit: number }>(u, `select * from public.create_my_company($1, 'UTC')`, [name])
  return { owner: u, org: o }
}
const take = (who: { id: string }, org: string, feature = 'scout') => db.as(who, `select public.ai_take($1, $2)`, [org, feature])
const apply = (args: { id?: string; type: string; org?: string | null; email?: string | null; sub?: string; plan?: string | null; status: string }) =>
  db.as<{ r: { organization_id?: string; plan?: string; duplicate?: boolean; unmatched?: boolean } }>('service_role',
    `select public.billing_apply($1, $2, $3, $4, 'cus_1', $5, $6, $7, now() + interval '30 days', false) as r`,
    [args.id ?? randomUUID(), args.type, args.org ?? null, args.email ?? null, args.sub ?? null, args.plan ?? null, args.status]).then((x) => x[0].r)

describe('trial', () => {
  it('a new company starts on a 30-day trial with AI on, 150 AI actions and 5 people', async () => {
    const { owner, org } = await signupCompany('Trialco')
    expect(org.plan).toBe('trial')
    expect(org.ai_monthly_limit).toBe(150)
    expect(new Date(org.trial_ends_at).getTime() - Date.now()).toBeGreaterThan(29.9 * 86400_000)
    expect(new Date(org.trial_ends_at).getTime() - Date.now()).toBeLessThan(30.1 * 86400_000)
    expect((org as { ai_enabled?: boolean }).ai_enabled).toBe(true)
    const [st] = await db.as<{ seats: number; seats_used: number; effective_plan: string }>(owner, `select * from public.billing_status($1)`, [org.id])
    expect(st).toMatchObject({ seats: 5, seats_used: 1, effective_plan: 'trial' })
    // Seats: 1 member + 4 pending invitations fill the 5.
    for (let i = 0; i < 4; i++) await db.as(owner, `select public.invite_member($1, $2, 'member')`, [org.id, `p${i}@trialco.test`])
    await expectCode(db.as(owner, `select public.invite_member($1, 'p5@trialco.test', 'member')`, [org.id]), 'OT402')
  })

  it('a trial past its end keeps its data but stops AI and invites', async () => {
    const { owner, org } = await signupCompany('Lapsedco')
    await db.sql(`update public.organizations set ai_enabled = true, trial_ends_at = now() - interval '1 minute' where id = $1`, [org.id])
    await expectCode(take(owner, org.id), 'OT402')
    await expectCode(db.as(owner, `select public.invite_member($1, 'x@lapsedco.test', 'member')`, [org.id]), 'OT402')
    expect((await db.as(owner, `select id from public.organizations where id = $1`, [org.id])).length).toBe(1)
  })
})

describe('paying', () => {
  it('a webhook matched by the checkout email turns on the plan and AI; replays are ignored', async () => {
    const { owner, org } = await signupCompany('Payco')
    await db.as(owner, `select public.billing_checkout_started($1, 'cks_1', $2, 'starter')`, [org.id, owner.email])
    await expectCode(db.as(platform.member, `select public.billing_checkout_started($1, 'cks_2', 'x@y.z', 'starter')`, [org.id]), 'OT403')
    // Metadata missing: matched by the email of the checkout.
    const wid = randomUUID()
    const r = await apply({ id: wid, type: 'subscription.active', email: owner.email.toUpperCase(), sub: 'sub_1', plan: 'starter', status: 'active' })
    expect(r).toMatchObject({ organization_id: org.id, plan: 'starter' })
    expect((await apply({ id: wid, type: 'subscription.active', email: owner.email, sub: 'sub_1', plan: 'starter', status: 'active' })).duplicate).toBe(true)
    const [o] = await db.sql<{ ai_enabled: boolean; ai_monthly_limit: number }>(`select ai_enabled, ai_monthly_limit from public.organizations where id = $1`, [org.id])
    expect(o).toEqual({ ai_enabled: true, ai_monthly_limit: 500 })
    // Starter: Scout yes, Content and Audit no.
    await take(owner, org.id, 'scout')
    await expectCode(take(owner, org.id, 'content'), 'OT402')
    // Upgrade (matched by subscription id), then cancellation lapses it.
    expect((await apply({ type: 'subscription.plan_changed', sub: 'sub_1', plan: 'agency', status: 'active' })).plan).toBe('agency')
    await take(owner, org.id, 'content')
    expect((await apply({ type: 'subscription.cancelled', sub: 'sub_1', status: 'cancelled' })).plan).toBe('lapsed')
    await expectCode(take(owner, org.id), 'OT402')
  })

  it('unmatched events change nothing; only the service role can apply them; the house company never changes', async () => {
    expect((await apply({ type: 'subscription.active', email: 'nobody@nowhere.test', status: 'active', plan: 'agency' })).unmatched).toBe(true)
    await expect(db.as(platform.admin, `select public.billing_apply('w', 'x', null, null, null, null, null, 'active', null, false)`)).rejects.toThrow()
    const house = await db.seedOrg('House', 'UTC')
    await db.sql(`update public.organizations set plan = 'house', ai_house = true where id = $1`, [house.orgId])
    await apply({ type: 'subscription.cancelled', org: house.orgId, status: 'cancelled' })
    expect((await db.sql<{ plan: string }>(`select plan from public.organizations where id = $1`, [house.orgId]))[0].plan).toBe('house')
  })
})

describe('platform admin', () => {
  it('can give a company complimentary access or a longer trial; nobody else can', async () => {
    const { owner, org } = await signupCompany('Betaco')
    await expectCode(db.as(owner, `select public.set_company_plan($1, 'comp')`, [org.id]), 'OT403')
    await db.as(platform.admin, `select public.set_company_plan($1, 'comp')`, [org.id])
    const [o] = await db.sql<{ plan: string; ai_enabled: boolean; ai_monthly_limit: number }>(`select plan, ai_enabled, ai_monthly_limit from public.organizations where id = $1`, [org.id])
    expect(o).toEqual({ plan: 'comp', ai_enabled: true, ai_monthly_limit: 2000 })
    await db.as(platform.admin, `select public.set_company_plan($1, 'trial', 30)`, [org.id])
    const [t] = await db.sql<{ trial_ends_at: string }>(`select trial_ends_at from public.organizations where id = $1`, [org.id])
    expect(new Date(t.trial_ends_at).getTime() - Date.now()).toBeGreaterThan(29.9 * 86400_000)
    // Comp companies can't start a checkout.
    await db.as(platform.admin, `select public.set_company_plan($1, 'comp')`, [org.id])
    await expectCode(db.as(owner, `select public.billing_checkout_started($1, 'cks_9', $2, 'agency')`, [org.id, owner.email]), 'OT409')
  })
})
