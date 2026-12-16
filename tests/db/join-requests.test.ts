// Public "request to join" and owner-only admins (owner + co-owner) in the Atmors workspace.
// Tags: FR-001 FR-002 SEC-AUTHZ SEC-ABUSE
import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, expectCode, type Db } from './harness'

const MIGRATION = '20261212000100_join_requests_single_admin.sql'
type U = { id: string; email: string }
const ids = {
  org: randomUUID(), other: randomUUID(),
  owner: randomUUID(), admin2: randomUUID(), admin3: randomUUID(), reviewer: randomUUID(), member: randomUUID(), platform: randomUUID(), otherAdmin: randomUUID(),
}
let db: Db
const owner: U = { id: ids.owner, email: 'owner@atmors.test' }
const admin2: U = { id: ids.admin2, email: 'admin2@atmors.test' } // co-owner
const admin3: U = { id: ids.admin3, email: 'admin3@atmors.test' }
const reviewer: U = { id: ids.reviewer, email: 'reviewer@atmors.test' }
const member: U = { id: ids.member, email: 'member@atmors.test' }
const otherAdmin: U = { id: ids.otherAdmin, email: 'boss@other.test' }

beforeAll(async () => {
  // Production as it was just before this migration: Atmors with three admins
  // (one of them made co-owner), a reviewer, a member, a pending admin
  // invitation and a platform admin who isn't an owner; plus a company created
  // through self sign-up.
  db = await createDb({
    beforeMigration: async (file, pg) => {
      if (file !== MIGRATION) return
      for (const [id, email] of [[ids.owner, owner.email], [ids.admin2, admin2.email], [ids.admin3, admin3.email], [ids.reviewer, reviewer.email],
        [ids.member, member.email], [ids.platform, 'platform@atmors.test'], [ids.otherAdmin, otherAdmin.email]]) {
        await pg.query(`insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, $2, now(), '{}')`, [id, email])
      }
      await pg.query(`insert into public.organizations (id, name, timezone, owner_id, created_at, plan) values ($1, 'Atmors', 'Asia/Kolkata', $2, now() - interval '1 year', 'comp')`, [ids.org, ids.owner])
      await pg.query(`insert into public.organizations (id, name, timezone, owner_id, created_via_signup) values ($1, 'Other Co', 'UTC', $2, true)`, [ids.other, ids.otherAdmin])
      await pg.query(`insert into public.memberships (organization_id, user_id, role) values
        ($1, $2, 'admin'), ($1, $3, 'admin'), ($1, $9, 'admin'), ($1, $4, 'reviewer'), ($1, $5, 'member'), ($1, $6, 'member'), ($7, $8, 'admin')`,
        [ids.org, ids.owner, ids.admin2, ids.reviewer, ids.member, ids.platform, ids.other, ids.otherAdmin, ids.admin3])
      await pg.query(`insert into public.invitations (organization_id, email, role, invited_by) values ($1, 'future-admin@atmors.test', 'admin', $2)`, [ids.org, ids.owner])
      await pg.query(`insert into app.platform_admins (user_id) values ($1)`, [ids.platform])
      await pg.query(`insert into app.co_owners (organization_id, user_id) values ($1, $2)`, [ids.org, ids.admin2])
    },
  })
}, 60_000)

const role = async (org: string, user: string) =>
  (await db.sql<{ role: string }>(`select role from public.memberships where organization_id = $1 and user_id = $2`, [org, user]))[0]?.role
const request = (email: string, name = 'Nia New', note = '') =>
  db.as<{ s: string }>('service_role', `select public.record_join_request($1, $2, $3) as s`, [email, name, note]).then((r) => r[0]!.s)
const decide = (who: U, id: string, approve: boolean) =>
  db.as<{ d: { status: string; email: string; invitation_id: string | null } }>(who, `select public.decide_join_request($1, $2) as d`, [id, approve]).then((r) => r[0]!.d)
const pendingId = async (email: string) =>
  (await db.sql<{ id: string }>(`select id from public.join_requests where email = $1 and status = 'pending'`, [email]))[0]!.id

describe('migration', () => {
  it('Atmors takes join requests; the sign-up company does not', async () => {
    const rows = await db.sql<{ id: string; accepts_join_requests: boolean }>(`select id, accepts_join_requests from public.organizations`)
    expect(rows.find((o) => o.id === ids.org)?.accepts_join_requests).toBe(true)
    expect(rows.find((o) => o.id === ids.other)?.accepts_join_requests).toBe(false)
  })

  it('leaves the owner and co-owner as the only admins and everyone else a member', async () => {
    expect(await role(ids.org, ids.owner)).toBe('admin')
    expect(await role(ids.org, ids.admin2)).toBe('admin')
    expect(await role(ids.org, ids.admin3)).toBe('member')
    expect(await role(ids.org, ids.reviewer)).toBe('member')
    expect(await role(ids.org, ids.member)).toBe('member')
    // Other companies keep their roles.
    expect(await role(ids.other, ids.otherAdmin)).toBe('admin')
    const log = await db.sql(`select 1 from public.audit_log where organization_id = $1 and action = 'member.role_changed'`, [ids.org])
    expect(log).toHaveLength(2)
  })

  it('turns pending admin invitations into member invitations', async () => {
    const [inv] = await db.sql<{ role: string }>(`select role from public.invitations where email = 'future-admin@atmors.test'`)
    expect(inv!.role).toBe('member')
  })

  it('puts the Atmors workspace on the unlimited house plan', async () => {
    const [o] = await db.sql<{ plan: string }>(`select plan from public.organizations where id = $1`, [ids.org])
    expect(o!.plan).toBe('house')
  })

  it('makes the owners the only platform admins', async () => {
    const rows = await db.sql<{ user_id: string }>(`select user_id from app.platform_admins`)
    expect(rows.map((r) => r.user_id).sort()).toEqual([ids.owner, ids.admin2].sort())
  })
})

describe('requests to join', () => {
  it('only the service role records a request, and input is checked', async () => {
    await expect(db.as(member, `select public.record_join_request('x@y.test', 'X', '')`)).rejects.toThrow()
    await expect(db.as('anon', `select public.record_join_request('x@y.test', 'X', '')`)).rejects.toThrow()
    await expectCode(request('not-an-email'), 'OT422')
    await expectCode(request('ok@x.test', '  '), 'OT422')
  })

  it('records one pending request and alerts each owner once', async () => {
    expect(await request('New@Person.test', 'Nia New', 'I write content')).toBe('requested')
    expect(await request('new@person.test', 'Nia Again')).toBe('requested')
    const rows = await db.sql<{ full_name: string; note: string }>(`select full_name, note from public.join_requests where email = 'new@person.test'`)
    expect(rows).toEqual([{ full_name: 'Nia New', note: 'I write content' }])
    const alerts = await db.sql<{ recipient_id: string }>(`select recipient_id from public.notifications where type = 'join_requested'`)
    expect(alerts.map((a) => a.recipient_id).sort()).toEqual([ids.owner, ids.admin2].sort())
    const [{ yes }] = await db.as<{ yes: boolean }>('service_role', `select public.join_request_pending('new@person.test') as yes`)
    expect(yes).toBe(true)
  })

  it('says when the email is already on the team or invited', async () => {
    expect(await request(member.email)).toBe('member')
    expect(await request('future-admin@atmors.test')).toBe('invited')
  })

  it('only the owners can see requests', async () => {
    const see = async (who: U) => (await db.as(who, `select id from public.join_requests`)).length
    expect(await see(owner)).toBeGreaterThan(0)
    expect(await see(admin2)).toBeGreaterThan(0)
    expect(await see(admin3)).toBe(0)
    expect(await see(member)).toBe(0)
    expect(await see(otherAdmin)).toBe(0)
    await expect(db.as(owner, `update public.join_requests set status = 'approved'`)).rejects.toThrow()
  })

  it('approving invites them as a member, and they can join', async () => {
    const id = await pendingId('new@person.test')
    await expectCode(decide(member, id, true), 'OT404')
    await expectCode(decide(otherAdmin, id, true), 'OT404')
    const d = await decide(owner, id, true)
    expect(d).toMatchObject({ status: 'approved', email: 'new@person.test' })
    await expectCode(decide(owner, id, false), 'OT409')
    const [inv] = await db.sql<{ id: string; role: string }>(`select id, role from public.invitations where id = $1`, [d.invitation_id])
    expect(inv!.role).toBe('member')
    const u = await db.createUser('new@person.test', 'Nia New')
    await db.as(u, `select public.accept_invitation($1)`, [inv!.id])
    expect(await role(ids.org, u.id)).toBe('member')
    expect(await request('new@person.test')).toBe('member')
  })

  it('a rejected person can’t ask again for 30 days', async () => {
    expect(await request('spam@person.test', 'Sam Spam')).toBe('requested')
    // The co-owner decides this one.
    const d = await decide(admin2, await pendingId('spam@person.test'), false)
    expect(d.status).toBe('rejected')
    expect(await request('spam@person.test', 'Sam Spam')).toBe('requested')
    const rows = await db.sql(`select 1 from public.join_requests where email = 'spam@person.test'`)
    expect(rows).toHaveLength(1)
    await db.sql(`update public.join_requests set decided_at = now() - interval '31 days' where email = 'spam@person.test'`)
    expect(await request('spam@person.test', 'Sam Spam')).toBe('requested')
    expect(await db.sql(`select 1 from public.join_requests where email = 'spam@person.test'`)).toHaveLength(2)
  })
})

describe('owners are the only admins', () => {
  it('the owner can only invite members', async () => {
    await expectCode(db.as(owner, `select public.invite_member($1, 'boss2@x.test', 'admin')`, [ids.org]), 'OT422')
    await expectCode(db.as(owner, `select public.invite_member($1, 'rev2@x.test', 'reviewer')`, [ids.org]), 'OT422')
    const [inv] = await db.as<{ role: string }>(owner, `select * from public.invite_member($1, 'plain@x.test', 'member')`, [ids.org])
    expect(inv!.role).toBe('member')
  })

  it('nobody can be promoted, and the owner stays admin', async () => {
    await expectCode(db.as(owner, `select public.set_member_role($1, $2, 'admin')`, [ids.org, ids.member]), 'OT422')
    await expectCode(db.as(owner, `select public.set_member_role($1, $2, 'reviewer')`, [ids.org, ids.member]), 'OT422')
    await expectCode(db.as(owner, `select public.set_member_role($1, $2, 'member')`, [ids.org, ids.owner]), 'OT409')
    // Former admins have no team powers left.
    await expectCode(db.as(admin3, `select public.invite_member($1, 'x@x.test', 'member')`, [ids.org]), 'OT403')
  })

  it('the co-owner has the same powers, and owners cannot demote or switch off each other', async () => {
    const [inv] = await db.as<{ role: string }>(admin2, `select * from public.invite_member($1, 'by-coowner@x.test', 'member')`, [ids.org])
    expect(inv!.role).toBe('member')
    const [{ ok }] = await db.as<{ ok: boolean }>(admin2, `select public.can_manage_team($1) as ok`, [ids.org])
    expect(ok).toBe(true)
    await expectCode(db.as(owner, `select public.set_member_role($1, $2, 'member')`, [ids.org, ids.admin2]), 'OT409')
    await expectCode(db.as(admin2, `select public.set_member_role($1, $2, 'member')`, [ids.org, ids.owner]), 'OT409')
    await expectCode(db.as(owner, `select public.set_member_status($1, $2, 'deactivated')`, [ids.org, ids.admin2]), 'OT409')
    await expectCode(db.as(admin2, `select public.set_member_status($1, $2, 'deactivated')`, [ids.org, ids.owner]), 'OT409')
    // Members can still be switched off and back on by a co-owner.
    await db.as(admin2, `select public.set_member_status($1, $2, 'deactivated')`, [ids.org, ids.admin3])
    await db.as(admin2, `select public.set_member_status($1, $2, 'active')`, [ids.org, ids.admin3])
  })

  it('other companies can still have several admins', async () => {
    const u = await db.createUser('second@other.test')
    await db.sql(`insert into public.memberships (organization_id, user_id, role) values ($1, $2, 'member')`, [ids.other, u.id])
    await db.as(otherAdmin, `select public.set_member_role($1, $2, 'admin')`, [ids.other, u.id])
    expect(await role(ids.other, u.id)).toBe('admin')
  })
})
