// Meetings (Calendly): linking, the service-role sync, alerts, outcomes and
// who can see them.  Tags: MEETINGS SEC-RLS SEC-AUTHZ
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, expectCode, type Db } from './harness'

let db: Db
let s: Awaited<ReturnType<Db['seedOrg']>>

const inDays = (d: number) => new Date(Date.now() + d * 86400_000).toISOString()
const row = (n: number, extra: Record<string, unknown> = {}) => ({
  invitee_uri: `https://api.calendly.com/scheduled_events/e${n}/invitees/i${n}`,
  event_uri: `https://api.calendly.com/scheduled_events/e${n}`,
  event_name: '20 min intro', start_at: inDays(2), end_at: inDays(2.01), join_url: 'https://meet.google.com/abc',
  name: `Person ${n}`, email: `P${n}@Example.test`, answers: [{ question: 'Company?', answer: '<b>Acme</b>' }],
  utm_source: '', status: 'booked', rescheduled: false, cancel_reason: '', booked_at: inDays(-1), updated_at: inDays(-1),
  ...extra,
})
const sync = (rows: object[], org = s.orgId, error: string | null = null) =>
  db.as<{ r: { rows?: number; new?: number; error?: boolean } }>('service_role', `select public.calendly_sync_meetings($1, $2::jsonb, 'Atmors', $3) as r`, [org, JSON.stringify(rows), error]).then((x) => x[0].r)
const alerts = () => db.sql<{ n: number }>(`select count(*)::int n from public.notifications where organization_id = $1 and type = 'meeting_booked'`, [s.orgId]).then((r) => r[0].n)

beforeAll(async () => {
  db = await createDb()
  s = await db.seedOrg('Meetings Co', 'UTC')
}, 60_000)

const TOKEN = 'eyJraWQiOiIxY2UxZTEzNjE3ZGNmNzY2YjNjZWJjY2Y4ZGM1YmFmYThhNjVlNjg0MDIzZjdjMzJiZTgzNDliMjM4MDEzNWI0'
const connect = (who: { id: string }, org: string, token = TOKEN) =>
  db.as(who, `select * from public.connect_calendly($1, $2, 'Meetings Co Calendly')`, [org, token])
const linked = () => db.as<{ organization_id: string; token: string | null; uses_server_token: boolean }>('service_role', `select * from public.calendly_linked_orgs()`)

describe('linking Calendly', () => {
  it('only an admin connects; the sync refuses an unlinked organization', async () => {
    await expectCode(sync([row(1)]), 'OT404')
    await expectCode(connect(s.reviewer, s.orgId), 'OT403')
    await expectCode(connect(s.member, s.orgId), 'OT403')
    await expectCode(connect(s.admin, s.orgId, 'short'), 'OT422')
    await connect(s.admin, s.orgId)
    const [st] = await db.as<{ organization_id: string; token_hint: string; uses_server_token: boolean }>(s.reviewer, `select * from public.calendly_sync_state`)
    expect(st).toMatchObject({ organization_id: s.orgId, token_hint: TOKEN.slice(-4), uses_server_token: false })
  })

  it('each company has its own token, readable only by the service role', async () => {
    const other = await db.seedOrg('Other Co', 'UTC')
    await connect(other.admin, other.orgId, `${TOKEN}other`)
    await expectCode(connect(s.admin, other.orgId), 'OT403')
    const byOrg = new Map((await linked()).map((r) => [r.organization_id, r.token]))
    expect(byOrg.get(s.orgId)).toBe(TOKEN)
    expect(byOrg.get(other.orgId)).toBe(`${TOKEN}other`)
    // Users can't read tokens in any way.
    await expect(db.as(s.admin, `select * from public.calendly_linked_orgs()`)).rejects.toThrow()
    await expect(db.as(s.admin, `select * from app.calendly_tokens`)).rejects.toThrow()
    await expect(db.as(s.admin, `select * from vault.decrypted_secrets`)).rejects.toThrow()
    expect(await db.as(s.admin, `select organization_id from public.calendly_sync_state where organization_id = $1`, [other.orgId])).toEqual([])
    // Reconnecting replaces the token; disconnecting removes it and stops the sync.
    await connect(other.admin, other.orgId, `${TOKEN}new`)
    expect((await linked()).find((r) => r.organization_id === other.orgId)?.token).toBe(`${TOKEN}new`)
    expect((await db.sql<{ n: number }>(`select count(*)::int n from vault.secrets where name = $1`, [`calendly_token:${other.orgId}`]))[0].n).toBe(1)
    await expectCode(db.as(other.member, `select public.disconnect_calendly($1)`, [other.orgId]), 'OT403')
    await db.as(other.admin, `select public.disconnect_calendly($1)`, [other.orgId])
    expect((await linked()).some((r) => r.organization_id === other.orgId)).toBe(false)
    expect((await db.sql<{ n: number }>(`select count(*)::int n from vault.secrets where name = $1`, [`calendly_token:${other.orgId}`]))[0].n).toBe(0)
  })

  it('users cannot call the sync themselves', async () => {
    await expect(db.as(s.admin, `select public.calendly_sync_meetings($1, '[]'::jsonb, '', null)`, [s.orgId])).rejects.toThrow()
    await expect(db.as('anon', `select public.calendly_sync_meetings($1, '[]'::jsonb, '', null)`, [s.orgId])).rejects.toThrow()
  })
})

describe('sync', () => {
  it('stores bookings, is idempotent, and the first sync sends no alerts', async () => {
    const r = await sync([row(1), row(2, { utm_source: 'Yung' })])
    expect(r).toEqual({ rows: 2, new: 2 })
    await sync([row(1), row(2, { utm_source: 'Yung' })])
    const ms = await db.as<{ invitee_email: string; utm_source: string; answers: { answer: string }[] }>(s.reviewer, `select * from public.meetings order by invitee_email`)
    expect(ms).toHaveLength(2)
    expect(ms[0].invitee_email).toBe('p1@example.test')
    expect(ms[1].utm_source).toBe('yung')
    expect(ms[0].answers[0].answer).toBe('<b>Acme</b>') // stored as text; the UI renders it as plain text
    expect(await alerts()).toBe(0)
  })

  it('a new upcoming booking alerts admins once; past ones and repeats do not', async () => {
    await sync([row(3)])
    await sync([row(3)])
    await sync([row(4, { start_at: inDays(-3) })])
    expect(await alerts()).toBe(1)
    const [n] = await db.sql<{ recipient_id: string; payload: Record<string, unknown> }>(`select recipient_id, payload from public.notifications where type = 'meeting_booked'`)
    expect(n.recipient_id).toBe(s.admin.id)
    expect(JSON.stringify(n.payload)).not.toContain('@')
  })

  it('cancellations and reschedules update the row', async () => {
    await sync([row(1, { status: 'cancelled', cancel_reason: 'Conflict', rescheduled: true })])
    const [m] = await db.as<{ status: string; cancel_reason: string; rescheduled: boolean }>(s.admin, `select * from public.meetings where invitee_email = 'p1@example.test'`)
    expect(m).toMatchObject({ status: 'cancelled', cancel_reason: 'Conflict', rescheduled: true })
  })

  it('drops rows with foreign URIs or bad dates and unsafe join links', async () => {
    const before = (await db.as(s.admin, `select id from public.meetings`)).length
    await sync([row(5, { invitee_uri: 'https://evil.example/x' }), row(6, { start_at: 'tomorrow' }), row(7, { join_url: 'javascript:alert(1)' })])
    const after = await db.as<{ join_url: string }>(s.admin, `select join_url from public.meetings where invitee_email = 'p7@example.test'`)
    expect((await db.as(s.admin, `select id from public.meetings`)).length).toBe(before + 1)
    expect(after[0].join_url).toBe('')
  })

  it('records a sync error without touching meetings', async () => {
    const r = await sync([], s.orgId, 'Calendly refused the token.')
    expect(r).toEqual({ error: true })
    const [st] = await db.as<{ last_error: string }>(s.admin, `select last_error from public.calendly_sync_state`)
    expect(st.last_error).toBe('Calendly refused the token.')
    await sync([row(1, { status: 'cancelled' })])
    expect((await db.as<{ last_error: string | null }>(s.admin, `select last_error from public.calendly_sync_state`))[0].last_error).toBeNull()
  })
})

describe('access and outcomes', () => {
  it('members and other organizations see nothing; nobody writes directly', async () => {
    expect(await db.as(s.member, `select id from public.meetings`)).toEqual([])
    expect(await db.as(s.member, `select organization_id from public.calendly_sync_state`)).toEqual([])
    const other = await db.seedOrg('Other meetings', 'UTC')
    expect(await db.as(other.admin, `select id from public.meetings`)).toEqual([])
    await expect(db.as(s.admin, `update public.meetings set outcome = 'held'`)).rejects.toThrow()
  })

  it('admins and reviewers mark past meetings held or no-show; not future ones', async () => {
    const [past] = await db.as<{ id: string }>(s.admin, `select id from public.meetings where invitee_email = 'p4@example.test'`)
    const [future] = await db.as<{ id: string }>(s.admin, `select id from public.meetings where invitee_email = 'p3@example.test'`)
    const [m] = await db.as<{ outcome: string }>(s.reviewer, `select * from public.set_meeting_outcome($1, 'held')`, [past.id])
    expect(m.outcome).toBe('held')
    const [cleared] = await db.as<{ outcome: string | null }>(s.admin, `select * from public.set_meeting_outcome($1, null)`, [past.id])
    expect(cleared.outcome).toBeNull()
    await expectCode(db.as(s.admin, `select public.set_meeting_outcome($1, 'held')`, [future.id]), 'OT409')
    await expectCode(db.as(s.admin, `select public.set_meeting_outcome($1, 'maybe')`, [past.id]), 'OT422')
    await expectCode(db.as(s.member, `select public.set_meeting_outcome($1, 'held')`, [past.id]), 'OT404')
  })

  it('a later sync keeps the outcome', async () => {
    const [past] = await db.as<{ id: string }>(s.admin, `select id from public.meetings where invitee_email = 'p4@example.test'`)
    await db.as(s.admin, `select public.set_meeting_outcome($1, 'no_show')`, [past.id])
    await sync([row(4, { start_at: inDays(-3), event_name: 'renamed' })])
    const [m] = await db.as<{ outcome: string; event_name: string }>(s.admin, `select outcome, event_name from public.meetings where id = $1`, [past.id])
    expect(m).toEqual({ outcome: 'no_show', event_name: 'renamed' })
  })
})

describe('scheduler token', () => {
  it('only the service role can check it; without Vault nothing matches', async () => {
    const [r] = await db.as<{ ok: boolean }>('service_role', `select public.calendly_cron_token_ok($1) as ok`, ['x'.repeat(64)])
    expect(r!.ok).toBe(false)
    const [short] = await db.as<{ ok: boolean }>('service_role', `select public.calendly_cron_token_ok('abc') as ok`)
    expect(short!.ok).toBe(false)
    await expect(db.as(s.admin, `select public.calendly_cron_token_ok($1)`, ['x'.repeat(64)])).rejects.toThrow()
    await expect(db.as('anon', `select public.calendly_cron_token_ok($1)`, ['x'.repeat(64)])).rejects.toThrow()
  })
})
