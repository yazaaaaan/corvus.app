// Scout (LinkedIn, DM flow): who can do what, link rules, the steps
// (requested → accepted → messaged → replied / interested), the conversation
// thread and the Outreach tracker numbers they move.  Tags: LEADS SEC-AUTHZ SEC-RLS SEC-INPUT
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, expectCode, type Db } from './harness'

let db: Db
let s: Awaited<ReturnType<Db['seedOrg']>>
let other: Awaited<ReturnType<Db['seedOrg']>>
let senderId: string

type Lead = {
  id: string; status: string; profile_url: string; draft: string; outreach_id: string | null; requested_at: string | null
  accepted_at: string | null; first_reply_at: string | null; interested_at: string | null; reply_verdict: string | null
}
type Who = Parameters<Db['as']>[0]
type Log = { sent: number; accepted: number; messages: number; replies: number; positive: number }

let n = 0
function add(who: Who, extra: { url?: string; outreach?: string | null; org?: string } = {}) {
  n += 1
  return db.as<Lead>(who, `select * from public.save_linkedin_lead($1, null, $2, $3, 'Acme', 'CEO at Acme', 'About me', 'Post: hiring is hard', 'Raised a seed round', $4, '')`,
    [extra.org ?? s.orgId, `Pat ${n}`, extra.url ?? `https://www.linkedin.com/in/pat-${n}/`, extra.outreach === undefined ? senderId : extra.outreach]).then((r) => r[0])
}
const step = (who: Who, id: string, to: string) => db.as<Lead>(who, `select * from public.set_linkedin_step($1, $2)`, [id, to]).then((r) => r[0])
const draft = (who: Who, id: string, text: string, source = 'claude') =>
  db.as<Lead>(who, `select * from public.save_linkedin_draft($1, $2, $3)`, [id, text, source]).then((r) => r[0])
const send = (who: Who, id: string, body: string) => db.as<Lead>(who, `select * from public.send_linkedin_message($1, $2)`, [id, body]).then((r) => r[0])
const unsend = (who: Who, id: string) => db.as<Lead>(who, `select * from public.unsend_linkedin_message($1)`, [id]).then((r) => r[0])
const reply = (who: Who, id: string, verdict: string, body = 'Sounds interesting', answer = 'Great, does Tuesday work for a 20-minute call?') =>
  db.as<Lead>(who, `select * from public.add_linkedin_reply($1, $2, $3, 'reason', $4)`, [id, body, verdict, answer]).then((r) => r[0])
const thread = (id: string) => db.sql<{ direction: string; body: string }>(`select direction, body from public.linkedin_messages where lead_id = $1 order by created_at, id`, [id])
async function todayLog(): Promise<Log> {
  const rows = await db.sql<Log>(
    `select sent, accepted, messages, replies, positive from public.outreach_logs where outreach_id = $1 and log_date = (now() at time zone 'UTC')::date`, [senderId])
  return rows[0] ?? { sent: 0, accepted: 0, messages: 0, replies: 0, positive: 0 }
}
/** A prospect who has accepted and has a DM drafted. */
async function accepted(who: Who = s.admin) {
  const a = await add(who)
  await step(who, a.id, 'request')
  await step(who, a.id, 'accept')
  return draft(who, a.id, 'Hi Pat, loved your post on hiring.')
}

beforeAll(async () => {
  db = await createDb()
  s = await db.seedOrg('LinkedIn Co', 'UTC')
  other = await db.seedOrg('Other Co', 'UTC')
  const [i] = await db.as<{ id: string }>(s.admin,
    `select * from public.save_outreach_id($1, null, 'Kinza', 'https://linkedin.com/in/kinza', '', '', 'UK', 'AI', '', 20, '')`, [s.orgId])
  senderId = i.id
}, 60_000)

describe('access', () => {
  it('admins and reviewers work the list; members cannot add or see it', async () => {
    const a = await add(s.admin)
    expect(a.status).toBe('new')
    expect((await add(s.reviewer)).status).toBe('new')
    await expectCode(add(s.member), 'OT403')
    expect(await db.as(s.member, `select id from public.linkedin_leads`)).toHaveLength(0)
    expect(await db.as(s.member, `select id from public.linkedin_messages`)).toHaveLength(0)
    await expectCode(step(s.member, a.id, 'request'), 'OT404')
  })

  it('reviewers send DMs (no approval step)', async () => {
    const a = await accepted(s.reviewer)
    expect((await send(s.reviewer, a.id, 'Hi Pat')).status).toBe('messaged')
  })

  it('another organization sees and touches nothing', async () => {
    const a = await accepted()
    expect(await db.as(other.admin, `select id from public.linkedin_leads where id = $1`, [a.id])).toHaveLength(0)
    await send(s.admin, a.id, 'Hi')
    expect(await db.as(other.admin, `select id from public.linkedin_messages where lead_id = $1`, [a.id])).toHaveLength(0)
    await expectCode(step(other.admin, a.id, 'skip'), 'OT404')
    await expectCode(reply(other.admin, a.id, 'maybe'), 'OT404')
    await expectCode(db.as(other.admin, `select public.delete_linkedin_lead($1)`, [a.id]), 'OT404')
    await expectCode(add(other.admin, { org: other.orgId, outreach: senderId }), 'OT422')
  })

  it('tables are read-only for signed-in users', async () => {
    await expect(db.as(s.admin, `update public.linkedin_leads set status = 'messaged'`)).rejects.toThrow()
    const a = await accepted()
    await expect(db.as(s.admin, `insert into public.linkedin_messages (organization_id, lead_id, direction, body, created_by) values ($1, $2, 'in', 'x', $3)`,
      [s.orgId, a.id, s.admin.id])).rejects.toThrow()
  })

  it('only admins delete and set the pitch', async () => {
    const a = await add(s.reviewer)
    await expectCode(db.as(s.reviewer, `select public.delete_linkedin_lead($1)`, [a.id]), 'OT403')
    await expectCode(db.as(s.reviewer, `select public.save_linkedin_pitch($1, 'x')`, [s.orgId]), 'OT403')
    await db.as(s.admin, `select public.save_linkedin_pitch($1, '  LinkedIn ghostwriting for founders  ')`, [s.orgId])
    const [p] = await db.as<{ pitch: string }>(s.reviewer, `select pitch from public.linkedin_settings where organization_id = $1`, [s.orgId])
    expect(p.pitch).toBe('LinkedIn ghostwriting for founders')
    await db.as(s.admin, `select public.delete_linkedin_lead($1)`, [a.id])
    expect(await db.as(s.admin, `select id from public.linkedin_leads where id = $1`, [a.id])).toHaveLength(0)
  })
})

describe('profile links', () => {
  it('stores one spelling per profile and refuses duplicates', async () => {
    const a = await add(s.admin, { url: 'HTTPS://www.LinkedIn.com/in/Sam-Lee/?utm_source=share#top' })
    expect(a.profile_url).toBe('https://www.linkedin.com/in/sam-lee')
    await expectCode(add(s.admin, { url: 'https://www.linkedin.com/in/sam-lee/' }), 'OT409')
    expect((await add(s.admin, { url: 'linkedin.com/in/no-scheme' })).profile_url).toBe('https://linkedin.com/in/no-scheme')
  })

  it('keeps the case of Sales Navigator links (their ids are case-sensitive)', async () => {
    const a = await add(s.admin, { url: 'https://www.LinkedIn.com/sales/lead/ACwAAB12xYz,NAME_SEARCH,Ab9c?_ntb=x' })
    expect(a.profile_url).toBe('https://www.linkedin.com/sales/lead/ACwAAB12xYz,NAME_SEARCH,Ab9c')
    await expectCode(add(s.admin, { url: 'https://www.linkedin.com/sales/lead/ACwAAB12xYz,NAME_SEARCH,Ab9c/' }), 'OT409')
  })

  it('accepts only LinkedIn links', async () => {
    for (const url of ['https://evil.test/in/x', 'https://linkedin.com.evil.test/in/x', 'javascript:alert(1)', 'https://linkedin.com/', '']) {
      await expectCode(add(s.admin, { url }), 'OT422')
    }
  })
})

describe('the DM flow and tracker numbers', () => {
  it('request, accept, DM, reply, interested: each counts once, and the thread keeps both sides', async () => {
    const before = await todayLog()
    const a = await add(s.admin)
    expect((await step(s.admin, a.id, 'request')).status).toBe('requested')
    expect(await todayLog()).toMatchObject({ sent: before.sent + 1 })
    expect((await step(s.admin, a.id, 'accept')).status).toBe('accepted')
    expect(await todayLog()).toMatchObject({ accepted: before.accepted + 1 })

    await draft(s.admin, a.id, 'Hi Pat, loved your post.')
    const m = await send(s.reviewer, a.id, 'Hi Pat, loved your post on hiring!') // edited before sending
    expect(m).toMatchObject({ status: 'messaged', draft: '' })
    expect(await todayLog()).toMatchObject({ messages: before.messages + 1 })

    const r1 = await reply(s.admin, a.id, 'maybe', 'What do you charge?', 'Depends on scope. What are you after?')
    expect(r1).toMatchObject({ status: 'replied', reply_verdict: 'maybe', draft: 'Depends on scope. What are you after?' })
    expect(await todayLog()).toMatchObject({ replies: before.replies + 1, positive: before.positive })

    await send(s.admin, a.id, 'Depends on scope. What are you after?')
    const r2 = await reply(s.admin, a.id, 'qualified', 'Let’s talk next week')
    expect(r2.status).toBe('interested')
    // Second reply doesn't count another reply; first interest counts one positive.
    expect(await todayLog()).toMatchObject({ messages: before.messages + 2, replies: before.replies + 1, positive: before.positive + 1 })

    expect(await thread(a.id)).toEqual([
      { direction: 'out', body: 'Hi Pat, loved your post on hiring!' },
      { direction: 'in', body: 'What do you charge?' },
      { direction: 'out', body: 'Depends on scope. What are you after?' },
      { direction: 'in', body: 'Let’s talk next week' },
    ])
  })

  it('undo steps take their numbers back off', async () => {
    const before = await todayLog()
    const a = await add(s.admin)
    await step(s.admin, a.id, 'request')
    await step(s.admin, a.id, 'accept')
    await draft(s.admin, a.id, 'Hi there')
    await send(s.admin, a.id, 'Hi there')
    const u = await unsend(s.admin, a.id)
    expect(u).toMatchObject({ status: 'accepted', draft: 'Hi there' })
    expect(await thread(a.id)).toEqual([])
    const back = await step(s.admin, a.id, 'unaccept')
    expect(back).toMatchObject({ status: 'requested', accepted_at: null, draft: '' })
    expect((await step(s.admin, a.id, 'unrequest')).status).toBe('new')
    expect(await todayLog()).toMatchObject(before)
  })

  it('refuses steps out of order', async () => {
    const a = await add(s.admin)
    await expectCode(step(s.admin, a.id, 'accept'), 'OT409')
    await expectCode(send(s.admin, a.id, 'Hi'), 'OT409')
    await expectCode(reply(s.admin, a.id, 'maybe'), 'OT409')
    await expectCode(draft(s.admin, a.id, 'Hi'), 'OT409')
    await expectCode(unsend(s.admin, a.id), 'OT409')
    await expectCode(step(s.admin, a.id, 'fly'), 'OT422')
    const b = await accepted()
    await expectCode(reply(s.admin, b.id, 'maybe'), 'OT409') // no DM sent yet
    await send(s.admin, b.id, 'Hi')
    await expectCode(reply(s.admin, b.id, 'hot'), 'OT422')
    await expectCode(reply(s.admin, b.id, 'maybe', '  '), 'OT422')
    await expectCode(send(s.admin, b.id, 'Again'), 'OT409') // waiting on them
  })

  it('a not-qualified reply after interest steps back to replied; marking interested again counts no new positive', async () => {
    const a = await accepted()
    await send(s.admin, a.id, 'Hi')
    await reply(s.admin, a.id, 'qualified')
    const before = await todayLog()
    expect((await reply(s.admin, a.id, 'not_qualified', 'Actually no budget')).status).toBe('replied')
    expect((await step(s.admin, a.id, 'interested')).status).toBe('interested')
    expect(await todayLog()).toMatchObject({ positive: before.positive })
  })

  it('DMs can be long, but not unlimited', async () => {
    const a = await accepted()
    expect((await draft(s.admin, a.id, 'x'.repeat(2000))).draft).toHaveLength(2000)
    await expectCode(draft(s.admin, a.id, 'x'.repeat(2001)), 'OT422')
    await expectCode(draft(s.admin, a.id, '   '), 'OT422')
  })

  it('without a sending ID nothing is logged', async () => {
    const before = await todayLog()
    const a = await add(s.admin, { outreach: null })
    await step(s.admin, a.id, 'request')
    await step(s.admin, a.id, 'accept')
    expect(await todayLog()).toMatchObject(before)
  })

  it('skip and restore return to the same step', async () => {
    const a = await add(s.admin)
    await step(s.admin, a.id, 'request')
    expect((await step(s.reviewer, a.id, 'skip')).status).toBe('skipped')
    expect((await step(s.reviewer, a.id, 'restore')).status).toBe('requested')
  })

  it('the sending ID is fixed once the request is sent', async () => {
    const a = await add(s.admin)
    await step(s.admin, a.id, 'request')
    const [e] = await db.as<Lead>(s.admin, `select * from public.save_linkedin_lead($1, $2, 'Pat', $3, '', '', '', '', 'Signal', null, 'note')`,
      [s.orgId, a.id, a.profile_url])
    expect(e.outreach_id).toBe(senderId)
  })
})

describe('normal profile links', () => {
  const save = (who: Who, id: string, url: string) =>
    db.as<Lead & { public_url: string }>(who, `select * from public.save_linkedin_public_url($1, $2)`, [id, url]).then((r) => r[0])

  it('admins and reviewers save an /in/ link for a Sales Navigator prospect; others cannot', async () => {
    const a = await add(s.admin, { url: 'https://www.linkedin.com/sales/lead/ACwAAZZ9,NAME_SEARCH,q1' })
    expect((await save(s.reviewer, a.id, 'https://www.LinkedIn.com/in/Pat-Q/?x=1')).public_url).toBe('https://www.linkedin.com/in/pat-q')
    expect((await save(s.admin, a.id, '')).public_url).toBe('')
    await expectCode(save(s.admin, a.id, 'https://www.linkedin.com/sales/lead/ACwAAZZ9,NAME_SEARCH,q1'), 'OT422')
    await expectCode(save(s.admin, a.id, 'https://evil.test/in/x'), 'OT422')
    await expectCode(save(s.member, a.id, 'https://www.linkedin.com/in/pat-q'), 'OT404')
    await expectCode(save(other.admin, a.id, 'https://www.linkedin.com/in/pat-q'), 'OT404')
  })
})

describe('niches', () => {
  const addNiche = (who: Who, name: string, org = s.orgId) =>
    db.as<{ id: string; name: string }>(who, `select * from public.add_linkedin_niche($1, $2)`, [org, name]).then((r) => r[0])
  const withNiche = (who: Who, niche: string | null, id: string | null = null, url = `https://www.linkedin.com/in/niche-${++n}`) =>
    db.as<Lead & { niche_id: string | null }>(who,
      `select * from public.save_linkedin_lead($1, $2, 'Nia', $3, 'Co', '', '', '', 'Signal', null, '', $4)`, [s.orgId, id, url, niche]).then((r) => r[0])

  it('admins and reviewers add niches; names are unique per organization, any case', async () => {
    const ai = await addNiche(s.reviewer, '  AI   Tools ')
    expect(ai.name).toBe('AI Tools')
    await expectCode(addNiche(s.admin, 'ai tools'), 'OT409')
    await expectCode(addNiche(s.member, 'Health'), 'OT403')
    await expectCode(addNiche(s.admin, '   '), 'OT422')
    expect((await addNiche(other.admin, 'AI Tools', other.orgId)).name).toBe('AI Tools') // another org may reuse it
    expect(await db.as(s.member, `select id from public.linkedin_niches`)).toHaveLength(0)
  })

  it('prospects take a niche from their own organization only, and can move', async () => {
    const fin = await addNiche(s.admin, 'Fintech')
    const health = await addNiche(s.admin, 'Health')
    const theirs = await addNiche(other.admin, 'Theirs', other.orgId)
    const a = await withNiche(s.admin, fin.id)
    expect(a.niche_id).toBe(fin.id)
    await expectCode(withNiche(s.admin, theirs.id), 'OT422')
    expect((await withNiche(s.reviewer, health.id, a.id, a.profile_url)).niche_id).toBe(health.id)
    // Older 11-argument calls still work and leave no niche.
    expect((await add(s.admin)) as unknown as { niche_id: string | null }).toMatchObject({ niche_id: null })
  })

  it('only admins rename or delete; deleting keeps its prospects', async () => {
    const x = await addNiche(s.admin, 'Edtech')
    const a = await withNiche(s.admin, x.id)
    await expectCode(db.as(s.reviewer, `select public.rename_linkedin_niche($1, 'EdTech')`, [x.id]), 'OT403')
    await expectCode(db.as(s.reviewer, `select public.delete_linkedin_niche($1)`, [x.id]), 'OT403')
    await expectCode(db.as(other.admin, `select public.delete_linkedin_niche($1)`, [x.id]), 'OT404')
    const [r] = await db.as<{ name: string }>(s.admin, `select * from public.rename_linkedin_niche($1, 'EdTech')`, [x.id])
    expect(r.name).toBe('EdTech')
    await db.as(s.admin, `select public.delete_linkedin_niche($1)`, [x.id])
    const [left] = await db.sql<{ niche_id: string | null }>(`select niche_id from public.linkedin_leads where id = $1`, [a.id])
    expect(left.niche_id).toBeNull()
  })
})

describe('moving to a sending ID', () => {
  const move = (who: Who, id: string, to: string | null) =>
    db.as<Lead>(who, `select * from public.set_linkedin_sender($1, $2)`, [id, to]).then((r) => r[0])

  it('works before the request is sent, only to IDs of the same organization', async () => {
    const a = await add(s.admin, { outreach: null })
    expect((await move(s.reviewer, a.id, senderId)).outreach_id).toBe(senderId)
    expect((await move(s.admin, a.id, null)).outreach_id).toBeNull()
    const [theirs] = await db.as<{ id: string }>(other.admin,
      `select * from public.save_outreach_id($1, null, 'Zed', '', '', '', 'UK', 'AI', '', 20, '')`, [other.orgId])
    await expectCode(move(s.admin, a.id, theirs.id), 'OT422')
    await expectCode(move(s.member, a.id, senderId), 'OT404')
    await expectCode(move(other.admin, a.id, senderId), 'OT404')
  })

  it('is refused once the request is sent, so the numbers stay with that ID', async () => {
    const a = await add(s.admin)
    await step(s.admin, a.id, 'request')
    await expectCode(move(s.admin, a.id, null), 'OT409')
  })
})

describe('follow-ups and second tries', () => {
  const ago = (id: string, days: number) => db.sql(`update public.linkedin_leads set first_dm_at = now() - ($2 || ' days')::interval where id = $1`, [id, String(days)])
  const row = (id: string) => db.sql<Lead & { followups_sent: number; attempt: number; cooldown_until: string | null; tried_ids: string[] }>(
    `select * from public.linkedin_leads where id = $1`, [id]).then((r) => r[0])
  const followupsToday = () => db.sql<{ followups: number }>(
    `select followups from public.outreach_logs where outreach_id = $1 and log_date = (now() at time zone 'UTC')::date`, [senderId]).then((r) => r[0]?.followups ?? 0)
  async function messaged() {
    const a = await accepted()
    await send(s.admin, a.id, 'First DM')
    return a
  }

  it('follow-ups are due on days 3, 7 and 14 after the first DM, then a 15-day break', async () => {
    const a = await messaged()
    const before = await followupsToday()
    await expectCode(send(s.admin, a.id, 'Too soon'), 'OT409')
    await expectCode(draft(s.admin, a.id, 'Too soon'), 'OT409')

    await ago(a.id, 3)
    expect((await draft(s.admin, a.id, 'Just checking in')).draft).toBe('Just checking in')
    expect((await send(s.reviewer, a.id, 'Just checking in')).status).toBe('messaged')
    await expectCode(send(s.admin, a.id, 'Again'), 'OT409') // follow-up 2 not due until day 7

    await ago(a.id, 7)
    expect((await send(s.admin, a.id, 'Second nudge')).status).toBe('messaged')
    await ago(a.id, 13)
    await expectCode(send(s.admin, a.id, 'Early'), 'OT409')
    await ago(a.id, 14)
    const last = await send(s.admin, a.id, 'Last one')
    expect(last.status).toBe('no_reply')
    const r = await row(a.id)
    expect(r.followups_sent).toBe(3)
    expect(new Date(r.cooldown_until!).getTime()).toBeGreaterThan(Date.now() + 14 * 86400_000)
    expect(await followupsToday()).toBe(before + 3)
    expect((await thread(a.id)).map((m) => m.body)).toEqual(['First DM', 'Just checking in', 'Second nudge', 'Last one'])
  })

  it('a reply stops follow-ups, even during the break', async () => {
    const a = await messaged()
    await ago(a.id, 3)
    await reply(s.admin, a.id, 'maybe', 'Busy, ping me later')
    await db.sql(`update public.linkedin_leads set status = 'messaged' where id = $1`, [a.id]) // we answered; waiting again
    await ago(a.id, 30)
    await expectCode(send(s.admin, a.id, 'Nudge'), 'OT409') // they've replied this try: no follow-ups

    const b = await messaged()
    for (const d of [3, 7, 14]) { await ago(b.id, d); await send(s.admin, b.id, `nudge ${d}`) }
    expect((await reply(s.admin, b.id, 'qualified', 'Sorry, was away — yes let’s talk')).status).toBe('interested')
    expect((await row(b.id)).cooldown_until).toBeNull()
  })

  it('undo takes back a follow-up (and the break)', async () => {
    const a = await messaged()
    for (const d of [3, 7, 14]) { await ago(a.id, d); await send(s.admin, a.id, `nudge ${d}`) }
    const before = await followupsToday()
    const u = await unsend(s.admin, a.id)
    expect(u).toMatchObject({ status: 'messaged', draft: 'nudge 14' })
    expect((await row(a.id)).followups_sent).toBe(2)
    expect(await followupsToday()).toBe(before - 1)
  })

  it('after the break, one second try from a different ID', async () => {
    const [ajit] = await db.as<{ id: string }>(s.admin,
      `select * from public.save_outreach_id($1, null, 'Ajit', 'https://linkedin.com/in/ajit', '', '', 'UK', 'AI', '', 20, '')`, [s.orgId])
    const a = await messaged()
    for (const d of [3, 7, 14]) { await ago(a.id, d); await send(s.admin, a.id, `nudge ${d}`) }
    const retry = (to: string) => db.as<Lead>(s.reviewer, `select * from public.retry_linkedin_lead($1, $2)`, [a.id, to]).then((r) => r[0])
    await expectCode(retry(ajit.id), 'OT409') // still in the break
    await db.sql(`update public.linkedin_leads set cooldown_until = now() - interval '1 minute' where id = $1`, [a.id])
    await expectCode(retry(senderId), 'OT422') // same ID again
    const r = await retry(ajit.id)
    expect(r).toMatchObject({ status: 'new', outreach_id: ajit.id, draft: '' })
    const full = await row(a.id)
    expect(full).toMatchObject({ attempt: 2, followups_sent: 0, tried_ids: [senderId] })
    // The old conversation stays; the first ID can't be picked again.
    expect(await thread(a.id)).toHaveLength(4)
    await expectCode(db.as(s.admin, `select * from public.set_linkedin_sender($1, $2)`, [a.id, senderId]), 'OT422')
    // No third try.
    await step(s.admin, a.id, 'request'); await step(s.admin, a.id, 'accept'); await draft(s.admin, a.id, 'Hi again'); await send(s.admin, a.id, 'Hi again')
    for (const d of [3, 7, 14]) { await ago(a.id, d); await send(s.admin, a.id, `again ${d}`) }
    await db.sql(`update public.linkedin_leads set cooldown_until = now() - interval '1 minute' where id = $1`, [a.id])
    await expectCode(retry(ajit.id), 'OT409')
  })
})
