// Content: admins only for now; people and posts, stages and input rules.
// Tags: CONTENT SEC-AUTHZ SEC-RLS SEC-INPUT
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, expectCode, type Db } from './harness'

let db: Db
let s: Awaited<ReturnType<Db['seedOrg']>>
let other: Awaited<ReturnType<Db['seedOrg']>>
type Who = Parameters<Db['as']>[0]
type Person = { id: string; kind: string; name: string; linkedin_url: string; writer_id: string | null }
type Post = { id: string; stage: string; posted_at: string | null; topic: string }

const person = (who: Who, extra: { kind?: string; url?: string; writer?: string | null; org?: string; ppw?: number } = {}) =>
  db.as<Person>(who, `select * from public.save_content_person($1, null, $2, 'Yazan', $3, 'Founder', $4, 'active', null, $5, null, '')`,
    [extra.org ?? s.orgId, extra.kind ?? 'inhouse', extra.url ?? '', extra.ppw ?? 3, extra.writer ?? null]).then((r) => r[0])
const post = (who: Who, personId: string, stage = 'idea', postUrl = '', org = s.orgId) =>
  db.as<Post>(who, `select * from public.save_content_post($1, null, $2, 'Why founders should post weekly', $3, null, null, '', $4, '')`,
    [org, personId, stage, postUrl]).then((r) => r[0])

beforeAll(async () => {
  db = await createDb()
  s = await db.seedOrg('Content Co', 'UTC')
  other = await db.seedOrg('Other Co', 'UTC')
}, 60_000)

describe('content', () => {
  it('only admins add people and posts, and only admins can see them', async () => {
    const p = await person(s.admin, { kind: 'client', url: 'https://www.LinkedIn.com/in/Jeff-Ryan/' })
    expect(p).toMatchObject({ kind: 'client', linkedin_url: 'https://www.linkedin.com/in/jeff-ryan' })
    await expectCode(person(s.reviewer), 'OT403')
    await expectCode(person(s.member), 'OT403')
    await post(s.admin, p.id)
    expect(await db.as(s.reviewer, `select id from public.content_people`)).toHaveLength(0)
    expect(await db.as(s.member, `select id from public.content_posts`)).toHaveLength(0)
    expect(await db.as(s.admin, `select id from public.content_posts`)).toHaveLength(1)
    await expect(db.as(s.admin, `update public.content_posts set stage = 'posted'`)).rejects.toThrow()
  })

  it('another organization sees and touches nothing', async () => {
    const p = await person(s.admin)
    const x = await post(s.admin, p.id)
    expect(await db.as(other.admin, `select id from public.content_people where id = $1`, [p.id])).toHaveLength(0)
    await expectCode(post(other.admin, p.id, 'idea', '', other.orgId), 'OT422')
    await expectCode(db.as(other.admin, `select public.set_content_stage($1, 'posted')`, [x.id]), 'OT404')
    await expectCode(db.as(other.admin, `select public.delete_content_person($1)`, [p.id]), 'OT404')
  })

  it('checks links, kinds, targets and team members', async () => {
    await expectCode(person(s.admin, { kind: 'vip' }), 'OT422')
    await expectCode(person(s.admin, { url: 'https://evil.test/in/x' }), 'OT422')
    await expectCode(person(s.admin, { ppw: 50 }), 'OT422')
    await expectCode(person(s.admin, { writer: other.admin.id }), 'OT422')
    expect((await person(s.admin, { writer: s.member.id })).writer_id).toBe(s.member.id)
    const p = await person(s.admin)
    await expectCode(post(s.admin, p.id, 'published'), 'OT422')
    await expectCode(post(s.admin, p.id, 'posted', 'javascript:alert(1)'), 'OT422')
  })

  it('stages move freely; posted records when', async () => {
    const p = await person(s.admin)
    const x = await post(s.admin, p.id)
    const [w] = await db.as<Post>(s.admin, `select * from public.set_content_stage($1, 'writing')`, [x.id])
    expect(w).toMatchObject({ stage: 'writing', posted_at: null })
    const [d] = await db.as<Post>(s.admin, `select * from public.set_content_stage($1, 'posted')`, [x.id])
    expect(d.posted_at).not.toBeNull()
    const [back] = await db.as<Post>(s.admin, `select * from public.set_content_stage($1, 'review')`, [x.id])
    expect(back.posted_at).toBeNull()
    await expectCode(db.as(s.reviewer, `select public.set_content_stage($1, 'posted')`, [x.id]), 'OT404')
  })

  it('deleting a person removes their posts', async () => {
    const p = await person(s.admin)
    await post(s.admin, p.id)
    await db.as(s.admin, `select public.delete_content_person($1)`, [p.id])
    expect(await db.sql(`select id from public.content_posts where person_id = $1`, [p.id])).toHaveLength(0)
  })
})
