// Platform admin by email: yazankhan@atmors.com gets the role once the email
// is confirmed, never before; other addresses never do.  Tags: SEC-AUTHZ
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Db } from './harness'

let db: Db
const isAdmin = async (id: string) => (await db.sql<{ n: number }>(`select count(*)::int as n from app.platform_admins where user_id = $1`, [id]))[0]!.n === 1

beforeAll(async () => { db = await createDb() }, 60_000)

describe('platform admin by email', () => {
  it('a confirmed account with the email is granted', async () => {
    const u = await db.createUser('YazanKhan@Atmors.com', 'Yazan')
    expect(await isAdmin(u.id)).toBe(true)
  })

  it('an unconfirmed account is not granted until it confirms', async () => {
    const id = '33333333-3333-4333-8333-333333333333'
    await db.pg.query(`delete from app.platform_admins`)
    await db.pg.query(`delete from public.profiles where lower(email) = 'yazankhan@atmors.com'`)
    await db.pg.query(`delete from auth.users where lower(email) = 'yazankhan@atmors.com'`)
    await db.pg.query(`insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, 'yazankhan@atmors.com', null, '{"full_name":"Imposter"}')`, [id])
    if ((await db.sql(`select 1 from public.profiles where user_id = $1`, [id])).length === 0)
      await db.pg.query(`insert into public.profiles (user_id, email, full_name) values ($1, 'yazankhan@atmors.com', 'Imposter')`, [id])
    expect(await isAdmin(id)).toBe(false)
    await db.pg.query(`update auth.users set email_confirmed_at = now() where id = $1`, [id])
    expect(await isAdmin(id)).toBe(true)
  })

  it('any other email is never granted', async () => {
    const u = await db.createUser('yatharth@atmors.com', 'Ops owner')
    expect(await isAdmin(u.id)).toBe(false)
  })
})
