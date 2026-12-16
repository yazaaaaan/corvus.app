// Leads (Yung mirror): sync-key auth, snapshot push, decision queue, RLS
// and admin alerts.  Tags: LEADS SEC-AUTHZ SEC-RLS SEC-INPUT
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, expectCode, type Db } from './harness'

let db: Db
let s: Awaited<ReturnType<Db['seedOrg']>>
let key: string

type Decision = { id: string; action: string; state: string; new_subject: string | null; new_body: string | null }

const company = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: `Co ${id}`, domain: `${id}.test`, website: `https://${id}.test`, industry: 'SaaS',
  signals: [{ code: 'FUNDING_ROUND', label: 'Funding round', value: 'Series A', evidence_url: `https://${id}.test/news` }],
  updated_at: '2026-11-02T20:45:23Z', ...extra,
})
const prospect = (id: string, companyId: string) => ({
  id, company_id: companyId, first_name: 'Pat', last_name: id, title: 'CEO', email: `${id}@x.test`,
  email_status: 'verified', status: 'new', score: 72, updated_at: '2026-11-02 20:45:23',
})
const draft = (id: string, prospectId: string, extra: Record<string, unknown> = {}) => ({
  id, prospect_id: prospectId, step: 1, kind: 'sequence', to_email: 'p@x.test', subject: 'Hello',
  body: 'Body <script>alert(1)</script>', status: 'pending_review', ...extra,
})

function snapshot(rows: { companies?: object[]; prospects?: object[]; outbox?: object[]; conversations?: object[] }, extra: Record<string, unknown> = {}) {
  const ids = (xs: object[] = []) => xs.map((x) => (x as { id: string }).id)
  return {
    yung: { running: true, sending_paused: false },
    stats: { companies: rows.companies?.length ?? 0 },
    ids: { companies: ids(rows.companies), prospects: ids(rows.prospects), outbox: ids(rows.outbox), conversations: ids(rows.conversations) },
    ...rows,
    ...extra,
  }
}

async function push(payload: object, k = key) {
  // The real script pushes every ~2 minutes; tests skip the 15 s floor.
  await db.sql(`update public.yung_sync_state set last_push_at = now() - interval '1 minute' where last_push_at is not null`)
  const [r] = await db.as<{ r: Record<string, number> }>('anon', `select public.yung_sync_push($1, $2::jsonb) as r`, [k, JSON.stringify(payload)])
  return r.r
}
const decide = (who: Parameters<Db['as']>[0], id: string, action: string, subject: string | null = null, body: string | null = null, org = s.orgId) =>
  db.as<Decision>(who, `select * from public.decide_lead_outbox($1, $2, $3, $4, $5)`, [org, id, action, subject, body]).then((r) => r[0])
const pull = (k = key) => db.as<{ id: string; outbox_yung_id: string; action: string }>('anon', `select * from public.yung_sync_pull($1)`, [k])

const base = {
  companies: [company('c1'), company('c2')],
  prospects: [prospect('p1', 'c1'), prospect('p2', 'c2')],
  outbox: [draft('o1', 'p1'), draft('o2', 'p1', { step: 2 }), draft('o3', 'p2', { status: 'sent', sent_at: '2026-11-02T10:00:00Z' }),
    draft('r1', 'p2', { kind: 'reply', subject: 'Re: Hello', conversation_id: 'v1' })],
  conversations: [{ id: 'v1', prospect_id: 'p2', intent: 'question', stage: 'engaged', status: 'replied',
    thread: [{ sender: 'yung', content: 'Hi', timestamp: '2026-11-02T10:00:00Z' }, { sender: 'prospect', content: 'Tell me more', timestamp: '2026-11-02T11:00:00Z' }] }],
}

beforeAll(async () => {
  db = await createDb()
  s = await db.seedOrg('Leads Co', 'UTC')
  const [k] = await db.as<{ k: string }>(s.admin, `select public.create_yung_sync_key($1) as k`, [s.orgId])
  key = k.k
}, 60_000)

describe('sync key', () => {
  it('is shown once and stored only as a hash', async () => {
    expect(key).toMatch(/^hsk_[0-9a-f]{64}$/)
    const rows = await db.sql<{ key_hash: string; key_hint: string }>(`select key_hash, key_hint from public.yung_sync_keys where organization_id = $1`, [s.orgId])
    expect(rows).toHaveLength(1)
    expect(rows[0].key_hash).not.toContain(key.slice(4, 20))
    expect(rows[0].key_hint).toBe(key.slice(-4))
  })

  it('only admins create or revoke keys; members cannot see key rows', async () => {
    await expectCode(db.as(s.member, `select public.create_yung_sync_key($1)`, [s.orgId]), 'OT403')
    await expectCode(db.as(s.reviewer, `select public.revoke_yung_sync_key($1)`, [s.orgId]), 'OT403')
    expect(await db.as(s.member, `select id from public.yung_sync_keys`)).toEqual([])
    expect((await db.as(s.admin, `select id from public.yung_sync_keys`)).length).toBe(1)
    await expect(db.as('anon', `select public.create_yung_sync_key($1)`, [s.orgId])).rejects.toThrow()
  })

  it('bad, empty and revoked keys are rejected', async () => {
    await expectCode(db.as('anon', `select public.yung_sync_pull($1)`, ['hsk_' + '0'.repeat(64)]), 'OT401')
    await expectCode(db.as('anon', `select public.yung_sync_pull($1)`, ['']), 'OT401')
    await expectCode(db.as('anon', `select public.yung_sync_push($1, '{}'::jsonb)`, ['nope']), 'OT401')
    const other = await db.seedOrg('Revoked Co', 'UTC')
    const [k] = await db.as<{ k: string }>(other.admin, `select public.create_yung_sync_key($1) as k`, [other.orgId])
    expect(await pull(k.k)).toEqual([])
    await db.as(other.admin, `select public.revoke_yung_sync_key($1)`, [other.orgId])
    await expectCode(pull(k.k), 'OT401')
    // Creating a new key retires the previous one.
    const [a] = await db.as<{ k: string }>(other.admin, `select public.create_yung_sync_key($1) as k`, [other.orgId])
    const [b] = await db.as<{ k: string }>(other.admin, `select public.create_yung_sync_key($1) as k`, [other.orgId])
    await expectCode(pull(a.k), 'OT401')
    expect(await pull(b.k)).toEqual([])
  })

  it('anon cannot read or write the mirror tables directly', async () => {
    await expect(db.as('anon', `select * from public.lead_prospects`)).rejects.toThrow()
    await expect(db.as('anon', `insert into public.lead_decisions (organization_id, outbox_yung_id, action, decided_by) values ($1, 'x', 'approve', $2)`, [s.orgId, s.admin.id])).rejects.toThrow()
    await expect(db.as(s.admin, `update public.lead_outbox set status = 'approved'`)).rejects.toThrow()
  })
})

describe('push', () => {
  it('mirrors the snapshot and is idempotent', async () => {
    const first = await push(snapshot(base))
    expect(first).toEqual({ companies: 2, prospects: 2, outbox: 4, conversations: 1 })
    const again = await push(snapshot(base))
    expect(again).toEqual(first)
    const [p] = await db.as<{ email: string; score: string }>(s.reviewer, `select email, score from public.lead_prospects where yung_id = 'p1'`)
    expect(p.email).toBe('p1@x.test')
    expect(Number(p.score)).toBe(72)
    const [c] = await db.as<{ signals: { code: string; evidence_url: string }[]; yung_updated_at: string }>(s.reviewer, `select signals, yung_updated_at from public.lead_companies where yung_id = 'c1'`)
    expect(c.signals[0].code).toBe('FUNDING_ROUND')
    expect(c.yung_updated_at).not.toBeNull()
    const [v] = await db.as<{ prospect_messages: number; thread: unknown[] }>(s.reviewer, `select prospect_messages, thread from public.lead_conversations where yung_id = 'v1'`)
    expect(v.prospect_messages).toBe(1)
    expect(v.thread).toHaveLength(2)
    const [st] = await db.as<{ yung_running: boolean; push_count: number }>(s.reviewer, `select yung_running, push_count from public.yung_sync_state`)
    expect(st.yung_running).toBe(true)
  })

  it('deletes rows Yung no longer has, and keeps rows listed only by id', async () => {
    await push(snapshot({ ...base, companies: [...base.companies, company('c9')] }))
    expect((await db.as(s.admin, `select id from public.lead_companies`)).length).toBe(3)
    // Unchanged rows are listed in ids but not re-sent: they stay.
    const r = await push({ ...snapshot(base), companies: [], prospects: [], outbox: [], conversations: [] })
    expect(r).toEqual({ companies: 2, prospects: 2, outbox: 4, conversations: 1 })
  })

  it('cleans unsafe links and odd values', async () => {
    await push(snapshot({ ...base, companies: [company('c1', {
      website: 'javascript:alert(1)', signals: [{ code: 'X', value: 'v', evidence_url: 'data:text/html,hi' }, 'junk'], updated_at: '2026-99-99',
    }), company('c2')] }))
    const [c] = await db.as<{ website: string; signals: { evidence_url: string }[]; yung_updated_at: string | null }>(s.admin, `select website, signals, yung_updated_at from public.lead_companies where yung_id = 'c1'`)
    expect(c.website).toBe('')
    expect(c.signals).toHaveLength(1)
    expect(c.signals[0].evidence_url).toBe('')
    expect(c.yung_updated_at).toBeNull()
    await push(snapshot(base))
  })

  it('rejects malformed or oversized payloads and pushes that come too fast', async () => {
    await expectCode(db.as('anon', `select public.yung_sync_push($1, '[]'::jsonb)`, [key]), 'OT422')
    await expectCode(db.as('anon', `select public.yung_sync_push($1, '{"companies": []}'::jsonb)`, [key]), 'OT422')
    await expectCode(push({ ...snapshot(base), companies: 'nope' }), 'OT422')
    await expectCode(push({ ids: { companies: [], prospects: [], outbox: [] } }), 'OT422')
    const big = { ...snapshot(base), stats: { pad: 'x'.repeat(7 * 1024 * 1024) } }
    await expectCode(push(big), 'OT422')
    await push(snapshot(base))
    await expectCode(db.as('anon', `select public.yung_sync_push($1, $2::jsonb)`, [key, JSON.stringify(snapshot(base))]), 'OT409')
  })
})

describe('decisions', () => {
  it('admins queue a decision; members and reviewers cannot', async () => {
    await expectCode(decide(s.member, 'o1', 'approve'), 'OT403')
    await expectCode(decide(s.reviewer, 'o1', 'approve'), 'OT403')
    const d = await decide(s.admin, 'o1', 'approve')
    expect(d.state).toBe('queued')
    expect((await db.as<Decision>(s.reviewer, `select * from public.lead_decisions where id = $1`, [d.id])).length).toBe(1)
  })

  it('a decision on an item that is not pending is refused', async () => {
    await expectCode(decide(s.admin, 'o3', 'approve'), 'OT409')
    await expectCode(decide(s.admin, 'missing', 'approve'), 'OT404')
    await expectCode(decide(s.admin, 'o2', 'publish'), 'OT422')
  })

  it('edits need a body; replies keep their subject', async () => {
    await expectCode(decide(s.admin, 'o2', 'edit', 'New subject', '  '), 'OT422')
    await expectCode(decide(s.admin, 'o2', 'edit', '', 'Body'), 'OT422')
    await expectCode(decide(s.admin, 'o2', 'edit', 'S', 'x'.repeat(20001)), 'OT422')
    const e = await decide(s.admin, 'r1', 'edit', 'Hijacked subject', 'New reply text')
    expect(e.new_subject).toBe('Re: Hello')
    expect(e.new_body).toBe('New reply text')
  })

  it('a newer decision replaces an older queued one; an approve keeps a queued edit', async () => {
    await decide(s.admin, 'o2', 'reject')
    await decide(s.admin, 'o2', 'edit', 'Better', 'Better body')
    await decide(s.admin, 'o2', 'approve')
    await decide(s.admin, 'o2', 'approve')
    const q = (await pull()).filter((d) => d.outbox_yung_id === 'o2')
    expect(q.map((d) => d.action)).toEqual(['edit', 'approve'])
    await decide(s.admin, 'o2', 'reject')
    expect((await pull()).filter((d) => d.outbox_yung_id === 'o2').map((d) => d.action)).toEqual(['reject'])
  })

  it('ack marks applied or failed once; other orgs cannot ack', async () => {
    const [d] = (await pull()).filter((x) => x.outbox_yung_id === 'o1')
    const other = await db.seedOrg('Other ack', 'UTC')
    const [ok] = await db.as<{ k: string }>(other.admin, `select public.create_yung_sync_key($1) as k`, [other.orgId])
    await db.as('anon', `select public.yung_sync_ack($1, $2, true, 'x')`, [ok.k, d.id])
    expect((await db.sql<Decision>(`select state from public.lead_decisions where id = $1`, [d.id]))[0].state).toBe('queued')
    await db.as('anon', `select public.yung_sync_ack($1, $2, false, 'Already sent')`, [key, d.id])
    await db.as('anon', `select public.yung_sync_ack($1, $2, true, 'late')`, [key, d.id])
    const [after] = await db.sql<Decision & { result_message: string }>(`select state, result_message from public.lead_decisions where id = $1`, [d.id])
    expect(after.state).toBe('failed')
    expect(after.result_message).toBe('Already sent')
    expect((await pull()).some((x) => x.id === d.id)).toBe(false)
  })
})

describe('isolation', () => {
  it('other organizations see nothing and cannot decide', async () => {
    const other = await db.seedOrg('Elsewhere', 'UTC')
    for (const t of ['lead_companies', 'lead_prospects', 'lead_outbox', 'lead_conversations', 'lead_decisions', 'yung_sync_state']) {
      expect(await db.as(other.admin, `select * from public.${t}`)).toEqual([])
    }
    await expectCode(decide(other.admin, 'o1', 'approve', null, null, other.orgId), 'OT404')
    await expectCode(decide(other.admin, 'o1', 'approve'), 'OT403')
    // Their key only ever touches their own mirror.
    const [k] = await db.as<{ k: string }>(other.admin, `select public.create_yung_sync_key($1) as k`, [other.orgId])
    await push(snapshot({}), k.k)
    expect((await db.as(s.admin, `select id from public.lead_companies`)).length).toBe(2)
  })
})

describe('alerts', () => {
  const count = (type: string) => db.sql<{ n: number }>(`select count(*)::int n from public.notifications where organization_id = $1 and type = $2`, [s.orgId, type]).then((r) => r[0].n)

  it('new drafts alert admins once, not on every sync', async () => {
    const before = await count('lead_drafts_waiting')
    const withNew = { ...base, outbox: [...base.outbox, draft('o4', 'p1', { step: 3 })] }
    await push(snapshot(withNew))
    await push(snapshot(withNew))
    expect(await count('lead_drafts_waiting')).toBe(before + 1)
    const [n] = await db.sql<{ recipient_id: string; payload: Record<string, unknown> }>(`select recipient_id, payload from public.notifications where type = 'lead_drafts_waiting' order by created_at desc limit 1`)
    expect(n.recipient_id).toBe(s.admin.id)
    expect(JSON.stringify(n.payload)).not.toContain('@')
  })

  it('interested and escalated replies alert once per new prospect message', async () => {
    const hot = (n: number, intent = 'interested') => ({ ...base, conversations: [{ ...base.conversations[0], intent,
      thread: Array.from({ length: n }, (_, i) => ({ sender: 'prospect', content: `m${i}`, timestamp: '2026-11-02T11:00:00Z' })) }] })
    const before = await count('lead_reply_hot')
    await push(snapshot(hot(1)))
    await push(snapshot(hot(1)))
    expect(await count('lead_reply_hot')).toBe(before + 1)
    await push(snapshot(hot(2)))
    expect(await count('lead_reply_hot')).toBe(before + 2)
    await push(snapshot(hot(2, 'escalate')))
    expect(await count('lead_reply_hot')).toBe(before + 3)
  })
})

describe('who can see leads', () => {
  it('admins and reviewers read prospect data; plain members see nothing', async () => {
    for (const t of ['lead_companies', 'lead_prospects', 'lead_outbox', 'lead_conversations', 'lead_decisions', 'yung_sync_state']) {
      expect(await db.as(s.member, `select * from public.${t}`), t).toEqual([])
      expect((await db.as(s.reviewer, `select * from public.${t}`)).length, t).toBeGreaterThan(0)
    }
  })
})


describe('sync now', () => {
  const poll = (k = key) => db.as<{ r: { sync_requested: boolean; decisions: number } }>('anon', `select public.yung_sync_poll($1) as r`, [k]).then((x) => x[0].r)
  const request = (who: Parameters<Db['as']>[0], org = s.orgId) =>
    db.as<{ r: { requested_at: string } }>(who, `select public.request_yung_sync($1) as r`, [org]).then((x) => x[0].r)

  it('admins and reviewers ask; members, anon and other orgs cannot', async () => {
    await push(snapshot(base))
    expect((await poll()).sync_requested).toBe(false)
    await request(s.reviewer)
    expect((await poll()).sync_requested).toBe(true)
    await expectCode(request(s.member), 'OT403')
    await expect(db.as('anon', `select public.request_yung_sync($1)`, [s.orgId])).rejects.toThrow()
    const other = await db.seedOrg('No Yung Co', 'UTC')
    await expectCode(request(other.admin, other.orgId), 'OT404') // never synced
    await expectCode(request(other.admin), 'OT403')
  })

  it('the next push answers the request; polling writes nothing', async () => {
    const [before] = await db.sql<{ last_used_at: string }>(`select last_used_at from public.yung_sync_keys where revoked_at is null`)
    await poll()
    const [after] = await db.sql<{ last_used_at: string }>(`select last_used_at from public.yung_sync_keys where revoked_at is null`)
    expect(after!.last_used_at).toEqual(before!.last_used_at)
    await db.sql(`update public.yung_sync_state set sync_requested_at = now() - interval '2 minutes'`) // asked before the push
    await push(snapshot(base))
    expect((await poll()).sync_requested).toBe(false)
  })

  it('reports queued decisions; a bad key is refused', async () => {
    const n = (await poll()).decisions
    await decide(s.admin, 'o1', 'approve')
    expect((await poll()).decisions).toBe(n + 1)
    await expectCode(poll('hsk_' + '0'.repeat(64)), 'OT401')
  })
})
