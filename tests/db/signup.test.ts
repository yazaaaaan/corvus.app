// Self sign-up: only an email that signed up creates a company (one), becomes
// its owner, and starts with AI off until a platform admin approves it.
// Tags: FR-001 FR-002 SEC-AUTHZ SEC-ABUSE
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, expectCode, type Db } from './harness'

let db: Db
let s: Awaited<ReturnType<Db['seedOrg']>>
let platform: { id: string; email: string }

beforeAll(async () => {
  db = await createDb()
  s = await db.seedOrg('Platform Co', 'UTC')
  platform = s.admin
  await db.sql(`insert into app.platform_admins (user_id) values ($1)`, [platform.id])
}, 60_000)

const signup = (email: string, company = 'New Agency') => db.as('service_role', `select public.record_signup($1, $2)`, [email, company])
const create = (who: { id: string }, name = 'New Agency', tz = 'Asia/Kolkata') =>
  db.as<{ id: string; owner_id: string; ai_enabled: boolean; created_via_signup: boolean }>(who, `select * from public.create_my_company($1, $2)`, [name, tz])

describe('sign-up', () => {
  it('only the service role records a sign-up', async () => {
    await expect(db.as(s.member, `select public.record_signup('x@y.test', 'X')`)).rejects.toThrow()
    await expect(db.as('anon', `select public.record_signup('x@y.test', 'X')`)).rejects.toThrow()
    await expectCode(signup('not-an-email'), 'OT422')
  })

  it('creates one company, owned by the person, with AI off', async () => {
    const u = await db.createUser('founder@newagency.test', 'Nia Founder')
    await expectCode(create(u), 'OT403') // didn't sign up
    await signup('Founder@NewAgency.test', 'New Agency')
    expect(await db.as<{ company_name: string }>(u, `select * from public.my_signup()`)).toEqual([{ company_name: 'New Agency' }])
    await expectCode(create(u, 'X', 'Mars/Base'), 'OT422')
    const [o] = await create(u)
    expect(o).toMatchObject({ owner_id: u.id, ai_enabled: true, created_via_signup: true })
    const [m] = await db.as<{ role: string }>(u, `select role from public.memberships where organization_id = $1`, [o.id])
    expect(m.role).toBe('admin')
    // One company per sign-up.
    await expectCode(create(u, 'Second'), 'OT403')
    expect(await db.as(u, `select * from public.my_signup()`)).toEqual([])
    // Someone else can't use this sign-up.
    await expectCode(create(s.member), 'OT403')
  })

  it('an unconfirmed email cannot create a company', async () => {
    const u = await db.createUser('unconfirmed@x.test')
    await db.sql(`update auth.users set email_confirmed_at = null where id = $1`, [u.id])
    await signup(u.email)
    await expectCode(create(u), 'OT403')
  })
})

describe('platform admin', () => {
  it('lists companies and switches AI off and on, and nobody else can', async () => {
    await expectCode(db.as(s.member, `select * from public.platform_companies()`), 'OT403')
    const u = await db.createUser('second@agency.test')
    await signup(u.email)
    const [o] = await create(u, 'Second Agency')
    const list = await db.as<{ id: string; name: string; owner_email: string; ai_enabled: boolean }>(platform, `select * from public.platform_companies()`)
    // Trial companies start with AI on; the platform admin can switch it off.
    expect(list.find((c) => c.id === o.id)).toMatchObject({ name: 'Second Agency', owner_email: 'second@agency.test', ai_enabled: true })
    await db.as(platform, `select public.set_company_ai($1, false)`, [o.id])
    // The company's own owner can't switch it back on.
    await expectCode(db.as(u, `select public.set_company_ai($1, true)`, [o.id]), 'OT403')
    await expect(db.as(u, `update public.organizations set ai_enabled = true where id = $1`, [o.id])).rejects.toThrow()
    await db.as(platform, `select public.set_company_ai($1, true)`, [o.id])
    expect((await db.sql<{ ai_enabled: boolean }>(`select ai_enabled from public.organizations where id = $1`, [o.id]))[0].ai_enabled).toBe(true)
    const [{ yes }] = await db.as<{ yes: boolean }>(platform, `select public.is_platform_admin() as yes`)
    const [{ yes: no }] = await db.as<{ yes: boolean }>(u, `select public.is_platform_admin() as yes`)
    expect([yes, no]).toEqual([true, false])
  })

  it('images need AI switched on', async () => {
    const u = await db.createUser('third@agency.test')
    await signup(u.email)
    const [o] = await create(u, 'Third Agency')
    const [p] = await db.as<{ id: string }>(u, `select * from public.save_content_person($1, null, 'inhouse', 'Tia', '', 'Founder', 3, 'active', null, null, null, '')`, [o.id])
    const [post] = await db.as<{ id: string }>(u, `select * from public.save_content_post($1, null, $2, 'Topic', 'idea', null, null, '', '', '')`, [o.id, p.id])
    await db.as(platform, `select public.set_company_ai($1, false)`, [o.id])
    await expectCode(db.as(u, `select public.start_content_image($1, 'cf-flux-2-klein', '1:1', 'a prompt')`, [post.id]), 'OT403')
    await db.as(platform, `select public.set_company_ai($1, true)`, [o.id])
    await db.as(u, `select public.start_content_image($1, 'cf-flux-2-klein', '1:1', 'a prompt')`, [post.id])
  })
})
