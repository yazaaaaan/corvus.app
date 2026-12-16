// End to end: the real scripts/yung-sync.mjs against a fake Yung dashboard
// (loopback HTTP), a Yung-shaped SQLite file, and a PostgREST stand-in backed
// by the PGlite database. Checks the push, the decision round trip, and that
// logs carry no names, emails, token or key.  Tags: LEADS SEC-SECRETS
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { execFile } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createDb, type Db } from './harness'

const SCRIPT = fileURLToPath(new URL('../../scripts/yung-sync.mjs', import.meta.url))
const TOKEN = 'dashboard-token-test-0123456789'

let db: Db
let s: Awaited<ReturnType<Db['seedOrg']>>
let key: string
let dir: string
let supa: Server
let yung: Server
let supaUrl: string
let yungUrl: string
const yungCalls: { method: string; path: string; auth: string | undefined; body: unknown }[] = []

function listen(server: Server) {
  return new Promise<string>((resolve) => server.listen(0, '127.0.0.1', () => {
    const a = server.address()
    resolve(`http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`)
  }))
}
const readJson = (req: import('node:http').IncomingMessage) => new Promise<unknown>((resolve) => {
  let b = ''
  req.on('data', (c) => { b += c })
  req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}) } catch { resolve(null) } })
})

function seedYungDb(file: string) {
  const h = new DatabaseSync(file)
  h.exec(`
    create table companies (id text primary key, name text, domain text, website text, description text, industry text,
      company_size text, location text, source text, created_at text, updated_at text);
    create table prospects (id text primary key, company_id text, first_name text, last_name text, email text, email_status text,
      title text, seniority text, linkedin_url text, status text, score real, personalization_notes text, timezone text,
      created_at text, updated_at text);
    create table observations (id integer primary key, company_id text, prospect_id text default '', signal_code text, value_num real,
      value_text text, confidence real, evidence_url text, observed_at text, run_id text);
    create table signal_codes (code text primary key, label text, description text);
    create table outbox (id text primary key, campaign_id text, prospect_id text, conversation_id text, step int, kind text, to_email text,
      subject text, body text, status text, send_at text, sent_at text, error text, approved_by text, created_at text, updated_at text);
    create table conversations (id text primary key, prospect_id text, campaign_id text, channel text, thread_json text, intent text,
      stage text, status text, created_at text, updated_at text);
    create table settings (key text primary key, value text, updated_at text);
    insert into companies values ('c1', 'Acme Robotics', 'acme.test', 'https://acme.test', 'Robots', 'Robotics', '11-50', 'Berlin', 'serp', '2026-11-01 10:00:00', '2026-11-01 10:00:00');
    insert into prospects values ('p1', 'c1', 'Zelda', 'Quartz', 'zelda@acme.test', 'verified', 'CEO', 'c', 'https://linkedin.com/in/zq', 'contacted', 81, 'notes', 'Europe/Berlin', '2026-11-01 10:00:00', '2026-11-01 10:00:00');
    insert into signal_codes values ('FUNDING_ROUND', 'Funding round', ''), ('YC_BACKED', 'YC backed', '');
    insert into observations (company_id, signal_code, value_num, value_text, evidence_url, observed_at) values
      ('c1', 'FUNDING_ROUND', null, 'Seed', 'https://acme.test/news', '2026-11-01 09:00:00'),
      ('c1', 'FUNDING_ROUND', null, 'Series A', 'https://acme.test/news2', '2026-11-01 10:00:00'),
      ('c1', 'YC_BACKED', 1, '', '', '2026-11-01 09:00:00'),
      ('c1', 'YC_BACKED', 0, '', '', '2026-11-01 10:00:00');
    insert into outbox values
      ('o1', 'k', 'p1', '', 1, 'sequence', 'zelda@acme.test', 'Quick idea', 'Hi Zelda', 'pending_review', null, null, '', '', '2026-11-01 10:00:00', '2026-11-01 10:00:00'),
      ('o2', 'k', 'p1', '', 2, 'sequence', 'zelda@acme.test', 'Following up', 'Hi again', 'pending_review', null, null, '', '', '2026-11-01 10:00:00', '2026-11-01 10:00:00');
    insert into conversations values ('v1', 'p1', 'k', 'email', '[{"sender":"prospect","content":"Sounds good","timestamp":"2026-11-02T09:00:00"}]',
      'interested', 'engaged', 'replied', '2026-11-02 09:00:00', '2026-11-02 09:00:00');
    insert into settings values ('sending_paused', '', '');
  `)
  h.close()
}

function run(extraEnv: Record<string, string> = {}) {
  return new Promise<{ code: number; out: string }>((resolve) => {
    execFile(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT, '--once'], {
      env: {
        NODE_ENV: 'test', PATH: process.env.PATH ?? '', SYSTEMROOT: process.env.SYSTEMROOT ?? '',
        YUNG_DIR: dir, YUNG_URL: yungUrl, NEXT_PUBLIC_SUPABASE_URL: supaUrl,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key', YUNG_SYNC_KEY: key, YUNG_SYNC_STATE: join(dir, 'cache', 'state.json'),
        ...extraEnv,
      },
      encoding: 'utf8',
      timeout: 60_000,
    }, (err, stdout, stderr) => resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, out: `${stdout}${stderr}` }))
  })
}
const allowPush = () => db.sql(`update public.yung_sync_state set last_push_at = now() - interval '1 minute'`)

beforeAll(async () => {
  db = await createDb()
  s = await db.seedOrg('Sync Co', 'UTC')
  key = (await db.as<{ k: string }>(s.admin, `select public.create_yung_sync_key($1) as k`, [s.orgId]))[0].k
  dir = mkdtempSync(join(tmpdir(), 'yung-sync-'))
  mkdirSync(join(dir, 'data'))
  seedYungDb(join(dir, 'data', 'harvey.db'))
  writeFileSync(join(dir, 'data', 'dashboard-token'), `${TOKEN}\n`)

  // PostgREST stand-in: POST /rest/v1/rpc/<fn> as the anon role.
  supa = createServer(async (req, res) => {
    const body = (await readJson(req)) as Record<string, unknown>
    const fn = req.url?.match(/^\/rest\/v1\/rpc\/(yung_sync_push|yung_sync_pull|yung_sync_ack)$/)?.[1]
    const reply = (status: number, data: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    if (!fn || req.headers.apikey !== 'test-anon-key') return reply(404, { message: 'no' })
    try {
      if (fn === 'yung_sync_push') {
        const [r] = await db.as<{ r: unknown }>('anon', `select public.yung_sync_push($1, $2::jsonb) as r`, [body.p_key, JSON.stringify(body.p_payload)])
        return reply(200, r.r)
      }
      if (fn === 'yung_sync_pull') return reply(200, await db.as('anon', `select * from public.yung_sync_pull($1)`, [body.p_key]))
      await db.as('anon', `select public.yung_sync_ack($1, $2, $3, $4)`, [body.p_key, body.p_decision_id, body.p_ok, body.p_message])
      return reply(204, null)
    } catch (e) {
      return reply(400, { code: (e as { code?: string }).code, message: (e as Error).message })
    }
  })
  // Yung dashboard stand-in.
  yung = createServer(async (req, res) => {
    const body = req.method === 'POST' ? await readJson(req) : undefined
    yungCalls.push({ method: req.method ?? '', path: req.url ?? '', auth: req.headers.authorization, body })
    const reply = (status: number, data: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return reply(401, { error: 'token' })
    if (req.url === '/api/yung/status') return reply(200, { running: true, pid: 1 })
    if (req.url === '/api/outbox/o1/approve') return reply(200, { success: true })
    if (req.url === '/api/outbox/o2/reject') return reply(409, { success: false, message: "That email is already sending or sent, so it can't be rejected." })
    return reply(404, { error: 'unexpected' })
  })
  ;[supaUrl, yungUrl] = await Promise.all([listen(supa), listen(yung)])
}, 60_000)

afterAll(() => {
  supa?.close()
  yung?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

describe('yung-sync script', () => {
  it('pushes a snapshot read from Yung (latest positive signals only)', async () => {
    const r = await run()
    expect(r.code, r.out).toBe(0)
    const [p] = await db.as<{ email: string; yung_updated_at: string }>(s.reviewer, `select email, yung_updated_at from public.lead_prospects`)
    expect(p.email).toBe('zelda@acme.test')
    expect(new Date(p.yung_updated_at).toISOString()).toBe('2026-11-01T10:00:00.000Z')
    const [c] = await db.as<{ signals: { code: string; value: string }[] }>(s.reviewer, `select signals from public.lead_companies`)
    expect(c.signals).toEqual([expect.objectContaining({ code: 'FUNDING_ROUND', value: 'Series A' })])
    expect((await db.as(s.reviewer, `select id from public.lead_outbox where status = 'pending_review'`)).length).toBe(2)
    const [st] = await db.as<{ yung_running: boolean; stats: Record<string, number> }>(s.reviewer, `select yung_running, stats from public.yung_sync_state`)
    expect(st.yung_running).toBe(true)
    expect(st.stats).toMatchObject({ companies: 1, prospects: 1, verified: 1, replied: 1, interested: 1 })
    // Only the status read so far; nothing to apply.
    expect(yungCalls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/yung/status'])
  })

  it('applies queued decisions on Yung and acks each one', async () => {
    await db.as(s.admin, `select public.decide_lead_outbox($1, 'o1', 'approve', null, null)`, [s.orgId])
    await db.as(s.admin, `select public.decide_lead_outbox($1, 'o2', 'reject', null, null)`, [s.orgId])
    await allowPush()
    const r = await run()
    expect(r.code, r.out).toBe(0)
    const posts = yungCalls.filter((c) => c.method === 'POST')
    expect(posts.map((c) => c.path)).toEqual(['/api/outbox/o1/approve', '/api/outbox/o2/reject'])
    expect(posts.every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true)
    const rows = await db.sql<{ outbox_yung_id: string; state: string; result_message: string | null }>(
      `select outbox_yung_id, state, result_message from public.lead_decisions order by outbox_yung_id`)
    expect(rows).toEqual([
      { outbox_yung_id: 'o1', state: 'applied', result_message: null },
      { outbox_yung_id: 'o2', state: 'failed', result_message: "That email is already sending or sent, so it can't be rejected." },
    ])
    expect(r.out).toContain('1 applied, 1 refused by Yung')
  })

  it('never logs names, emails, the token or the sync key', async () => {
    await allowPush()
    const r = await run()
    for (const secret of ['Zelda', 'Quartz', 'zelda@acme.test', TOKEN, key, key.slice(4, 20)]) expect(r.out).not.toContain(secret)
    expect(r.out).toMatch(/pushed companies 1 \(0 changed\)/)
  })

  it('keeps pushing when the dashboard is down and says so once', async () => {
    await allowPush()
    const r = await run({ YUNG_URL: 'http://127.0.0.1:9' })
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('Start `yung dashboard` first')
    const [st] = await db.sql<{ yung_running: boolean; last_error: string }>(`select yung_running, last_error from public.yung_sync_state`)
    expect(st.last_error).toContain('not running')
  })

  it('refuses to start without a valid configuration or with a remote Yung URL', async () => {
    expect((await run({ YUNG_SYNC_KEY: 'nope' })).code).toBe(1)
    const remote = await run({ YUNG_URL: 'http://example.com:5555' })
    expect(remote.code).toBe(1)
    expect(remote.out).toContain('YUNG_URL must point at this machine')
  })

  it('reports a revoked key clearly', async () => {
    await db.as(s.admin, `select public.revoke_yung_sync_key($1)`, [s.orgId])
    await allowPush()
    const r = await run()
    expect(r.code).toBe(1)
    expect(r.out).toContain('OPS rejected the sync key')
  })
})
