// AI actions: taken before each AI call, refunded on failure, capped per month
// for non-house companies unless they bring their own Gemini key.
// Tags: SEC-AUTHZ SEC-SECRETS SEC-ABUSE
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, expectCode, type Db } from './harness'

let db: Db
let house: Awaited<ReturnType<Db['seedOrg']>>
let agency: Awaited<ReturnType<Db['seedOrg']>>

type Take = { event_id: string; route: string; used: number; limit: number | null }
const take = (who: { id: string }, org: string, feature = 'scout') =>
  db.as<{ r: Take }>(who, `select public.ai_take($1, $2) as r`, [org, feature]).then((x) => x[0].r)
const KEY = 'AIzaSyD-test-key-0123456789abcdefghij'

beforeAll(async () => {
  db = await createDb()
  house = await db.seedOrg('House', 'UTC')
  agency = await db.seedOrg('Agency', 'UTC')
  await db.sql(`update public.organizations set ai_house = true, ai_monthly_limit = null where id = $1`, [house.orgId])
  await db.sql(`update public.organizations set ai_house = false, ai_monthly_limit = 2 where id = $1`, [agency.orgId])
}, 60_000)

describe('taking AI actions', () => {
  it('house runs on its own key with no limit', async () => {
    for (let i = 0; i < 3; i++) expect((await take(house.admin, house.orgId)).route).toBe('house')
  })

  it('an agency is capped per month on the shared key; failures are refunded', async () => {
    const a = await take(agency.member, agency.orgId, 'content')
    expect(a).toMatchObject({ route: 'shared', used: 1, limit: 2 })
    const b = await take(agency.admin, agency.orgId)
    expect(b.used).toBe(2)
    await expectCode(take(agency.admin, agency.orgId), 'OT429')
    // Only the person who took it can refund it, once.
    await db.as(agency.admin, `select public.ai_refund($1)`, [a.event_id])
    await expectCode(take(agency.admin, agency.orgId), 'OT429')
    await db.as(agency.member, `select public.ai_refund($1)`, [a.event_id])
    await db.as(agency.member, `select public.ai_refund($1)`, [a.event_id])
    expect((await take(agency.admin, agency.orgId)).used).toBe(2)
  })

  it('outsiders, unknown features and unapproved companies are refused; helpers are private', async () => {
    await expectCode(take(house.admin, agency.orgId), 'OT403')
    await expectCode(take(agency.admin, agency.orgId, 'image'), 'OT422')
    await db.sql(`update public.organizations set ai_enabled = false where id = $1`, [agency.orgId])
    await expectCode(take(agency.admin, agency.orgId), 'OT403')
    await db.sql(`update public.organizations set ai_enabled = true where id = $1`, [agency.orgId])
    await expect(db.as(agency.admin, `select app.ai_take($1, 'scout', $2)`, [agency.orgId, agency.admin.id])).rejects.toThrow()
    await expect(db.as(agency.admin, `select * from public.ai_events`)).rejects.toThrow()
  })

  it('an own Gemini key lifts the limit, stays secret, and can be removed', async () => {
    await expectCode(db.as(agency.member, `select public.set_company_ai_key($1, $2)`, [agency.orgId, KEY]), 'OT403')
    await expectCode(db.as(agency.admin, `select public.set_company_ai_key($1, 'short')`, [agency.orgId]), 'OT422')
    await expectCode(db.as(house.admin, `select public.set_company_ai_key($1, $2)`, [house.orgId, KEY]), 'OT409')
    await db.as(agency.admin, `select public.set_company_ai_key($1, $2)`, [agency.orgId, KEY])
    const own = await take(agency.member, agency.orgId)
    expect(own.route).toBe('own')
    const [{ k }] = await db.as<{ k: string }>('service_role', `select public.company_ai_key($1) as k`, [agency.orgId])
    expect(k).toBe(KEY)
    await expect(db.as(agency.admin, `select public.company_ai_key($1)`, [agency.orgId])).rejects.toThrow()
    const [st] = await db.as<{ used: number; key_hint: string; own_key_actions: number }>(agency.admin, `select * from public.ai_status($1)`, [agency.orgId])
    expect(st).toMatchObject({ used: 2, key_hint: KEY.slice(-4), own_key_actions: 1 })
    await expectCode(db.as(agency.member, `select * from public.ai_status($1)`, [agency.orgId]), 'OT403')
    await db.as(agency.admin, `select public.remove_company_ai_key($1)`, [agency.orgId])
    await expectCode(take(agency.admin, agency.orgId), 'OT429')
  })

  it('images count, and a failed image is given back', async () => {
    await db.sql(`update public.organizations set ai_monthly_limit = 3 where id = $1`, [agency.orgId])
    const [p] = await db.as<{ id: string }>(agency.admin, `select * from public.save_content_person($1, null, 'inhouse', 'Tia', '', 'Founder', 3, 'active', null, null, null, '')`, [agency.orgId])
    const [post] = await db.as<{ id: string }>(agency.admin, `select * from public.save_content_post($1, null, $2, 'Topic', 'idea', null, null, '', '', '')`, [agency.orgId, p.id])
    const [{ j }] = await db.as<{ j: { id: string } }>(agency.admin, `select public.start_content_image($1, 'cf-flux-2-klein', '1:1', 'a prompt') as j`, [post.id])
    await expectCode(db.as(agency.admin, `select public.start_content_image($1, 'cf-flux-2-klein', '1:1', 'a prompt')`, [post.id]), 'OT429')
    await db.as('service_role', `select public.finish_content_image($1, false, null, 'boom', null)`, [j.id])
    await db.as(agency.admin, `select public.start_content_image($1, 'cf-flux-2-klein', '1:1', 'a prompt')`, [post.id])
  })
})

describe('platform admin', () => {
  it('sees usage and sets limits; nobody else can', async () => {
    await db.sql(`insert into app.platform_admins (user_id) values ($1) on conflict do nothing`, [house.admin.id])
    const list = await db.as<{ id: string; ai_used: number; ai_monthly_limit: number; ai_house: boolean }>(house.admin, `select * from public.platform_companies()`)
    expect(list.find((c) => c.id === agency.orgId)).toMatchObject({ ai_used: 3, ai_monthly_limit: 3, ai_house: false })
    await expectCode(db.as(agency.admin, `select public.set_company_ai_limit($1, 1000)`, [agency.orgId]), 'OT403')
    await db.as(house.admin, `select public.set_company_ai_limit($1, 1000)`, [agency.orgId])
    expect((await take(agency.admin, agency.orgId)).limit).toBe(1000)
  })
})
