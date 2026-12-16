#!/usr/bin/env node
// yung-sync: the bridge between Yung (cold-email agent on this laptop) and
// Atomos OPS. Runs next to Yung; nothing on the laptop is exposed.
//
//   1. pull queued approve / reject / edit decisions from OPS
//   2. apply them through Yung's local dashboard API, ack each one
//   3. push a snapshot of Yung's data (read-only from its SQLite file)
//
// Between syncs it checks OPS every 10 s (one cheap read) for a "Sync now" press
// or new approvals, and syncs at once when there is one.
//
// Usage:  npm run yung:sync              (loop, every YUNG_SYNC_INTERVAL s, default 120)
//         npm run yung:sync -- --once    (one cycle, then exit)
//         npm run yung:sync -- --full    (resend every row, e.g. after an OPS reset)
//         npm run yung:sync -- --dry-run (read Yung's data and print counts; contacts nothing)
//
// Rules: never logs names, emails, the dashboard token or the sync key; only
// calls Yung's three decision endpoints (+ a status read); never writes to
// Yung's database.  Needs Node 22.5+ (built-in node:sqlite).  Tags: LEADS
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = new Set(process.argv.slice(2))
const ONCE = args.has('--once')
let forceFull = args.has('--full')

const YUNG_DIR = process.env.YUNG_DIR || 'C:\\Users\\yazan\\harvey'
const YUNG_URL = (process.env.YUNG_URL || 'http://127.0.0.1:5555').replace(/\/+$/, '')
const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '')
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
const SYNC_KEY = process.env.YUNG_SYNC_KEY || ''
const INTERVAL_S = Math.max(30, Number(process.env.YUNG_SYNC_INTERVAL) || 120)
const POLL_S = 10 // "Sync now" / new approvals check
const MIN_GAP_S = 16 // the database allows one push per 15 s

const DB_PATH = join(YUNG_DIR, 'data', 'harvey.db')
const TOKEN_PATH = join(YUNG_DIR, 'data', 'dashboard-token')
// Row fingerprints (hashes only) so unchanged rows aren't re-sent. Git-ignored.
const CACHE_PATH = process.env.YUNG_SYNC_STATE || join(dirname(fileURLToPath(import.meta.url)), '..', '.yung-sync', 'state.json')

// Per-push budget (the database caps a push at 6 MB and these row counts).
const MAX_PUSH_BYTES = 4 * 1024 * 1024
const MAX_ROWS = { companies: 5000, prospects: 5000, outbox: 5000, conversations: 2000 }
const TABLES = /** @type {const} */ (['companies', 'prospects', 'outbox', 'conversations'])

// ----------------------------------------------------------------- logging --
const log = (msg) => console.log(`[yung-sync ${new Date().toLocaleTimeString()}] ${msg}`)
const warned = new Set()
/** Print a warning once until it clears (no spam every cycle). */
function warnOnce(key, msg) {
  if (warned.has(key)) return
  warned.add(key)
  log(msg)
}
const clearWarn = (key) => warned.delete(key)

class Fatal extends Error {}

// ------------------------------------------------------------------ config --
function checkConfig() {
  const problems = []
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 5)) problems.push(`Node 22.5+ is required (this is ${process.versions.node})`)
  if (!/^https:\/\/[^\s/]+/.test(SUPABASE_URL) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(SUPABASE_URL)) problems.push('NEXT_PUBLIC_SUPABASE_URL must be the https:// project URL')
  if (!ANON_KEY) problems.push('NEXT_PUBLIC_SUPABASE_ANON_KEY is missing')
  if (!/^hsk_[0-9a-f]{64}$/.test(SYNC_KEY)) problems.push('YUNG_SYNC_KEY is missing or malformed (create one in OPS → Settings → Yung)')
  let host = ''
  try { host = new URL(YUNG_URL).hostname } catch { /* reported below */ }
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) problems.push('YUNG_URL must point at this machine (127.0.0.1)')
  if (!existsSync(DB_PATH)) problems.push(`Yung's database was not found under YUNG_DIR (${YUNG_DIR})`)
  if (problems.length) throw new Fatal(problems.join('\n  - '))
}

// ---------------------------------------------------------------- Supabase --
async function rpc(name, body) {
  const headers = { apikey: ANON_KEY, 'Content-Type': 'application/json', Accept: 'application/json' }
  // Legacy JWT anon keys also go in Authorization; new sb_publishable_ keys don't.
  if (!ANON_KEY.startsWith('sb_')) headers.Authorization = `Bearer ${ANON_KEY}`
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  if (!res.ok) {
    const err = new Error(json?.message || `OPS returned HTTP ${res.status}`)
    err.code = json?.code || String(res.status)
    throw err
  }
  return json
}

// ------------------------------------------------------------------ Yung --
function readToken() {
  try {
    const t = readFileSync(TOKEN_PATH, 'utf8').trim()
    return t || null
  } catch {
    return null
  }
}

/** Yung dashboard request. Returns {status, json} or null if it isn't reachable. */
async function yung(path, token, init = {}) {
  try {
    const res = await fetch(`${YUNG_URL}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(30_000),
    })
    let json = null
    try { json = await res.json() } catch { /* empty or not JSON */ }
    return { status: res.status, json }
  } catch {
    return null
  }
}

// Only these three. Nothing else on Yung is ever called with a write.
const DECISION_CALL = {
  approve: (id) => ({ path: `/api/outbox/${encodeURIComponent(id)}/approve`, body: {} }),
  reject: (id) => ({ path: `/api/outbox/${encodeURIComponent(id)}/reject`, body: {} }),
  edit: (id, d) => ({ path: `/api/outbox/${encodeURIComponent(id)}/edit`, body: { subject: d.new_subject ?? '', body: d.new_body ?? '' } }),
}

/** Apply queued decisions. Returns counts. Stops (leaving the rest queued) if Yung goes away. */
async function applyDecisions(token) {
  const queued = (await rpc('yung_sync_pull', { p_key: SYNC_KEY })) ?? []
  const counts = { applied: 0, failed: 0, left: 0 }
  const failedEdit = new Set()
  for (const d of queued) {
    const call = DECISION_CALL[d.action]
    if (!call || typeof d.outbox_yung_id !== 'string') continue
    if (d.action === 'approve' && failedEdit.has(d.outbox_yung_id)) {
      // Never send the original text after the reviewer's edit was refused.
      await rpc('yung_sync_ack', { p_key: SYNC_KEY, p_decision_id: d.id, p_ok: false, p_message: "Not approved: the edit before it didn't apply." })
      counts.failed++
      continue
    }
    const { path, body } = call(d.outbox_yung_id, d)
    const res = await yung(path, token, { method: 'POST', body: JSON.stringify(body) })
    if (!res) { counts.left = queued.length - counts.applied - counts.failed; break }
    if (res.status === 401 || res.status === 403) {
      warnOnce('token', 'Yung refused the dashboard token. Restart `yung dashboard` (it rewrites data/dashboard-token).')
      counts.left = queued.length - counts.applied - counts.failed
      break
    }
    if (res.status >= 500) { counts.left++; continue } // transient: retry next cycle
    const ok = res.status >= 200 && res.status < 300 && res.json?.success !== false
    const message = ok ? '' : String(res.json?.message || res.json?.error || `Yung refused it (HTTP ${res.status})`)
    await rpc('yung_sync_ack', { p_key: SYNC_KEY, p_decision_id: d.id, p_ok: ok, p_message: message.slice(0, 500) })
    if (ok) counts.applied++
    else {
      counts.failed++
      if (d.action === 'edit') failedEdit.add(d.outbox_yung_id)
    }
  }
  return counts
}

// ---------------------------------------------------------- read snapshot --
const isoUtc = (v) => {
  if (v == null || v === '') return null
  const s = String(v)
  // Yung stores naive UTC ("2026-11-02 20:45:23" / "...T20:40:44.602484").
  return /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s) ? `${s.replace(' ', 'T').replace(/(\.\d{6})\d+$/, '$1')}Z` : s
}
const str = (v) => (v == null ? '' : String(v))

async function readSnapshot() {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(DB_PATH, { readOnly: true })
  try {
    const cols = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((r) => r.name))
    const has = { companies: cols('companies'), prospects: cols('prospects'), outbox: cols('outbox'), conversations: cols('conversations') }
    const pick = (t, c) => (has[t].has(c) ? c : `NULL AS ${c}`)

    // Company-level signals: latest sighting per (company, code); positive only.
    const obs = db.prepare(`
      SELECT o.company_id, o.signal_code AS code, o.value_num, o.value_text, o.evidence_url, o.observed_at,
             COALESCE(NULLIF(s.label, ''), o.signal_code) AS label
        FROM observations o LEFT JOIN signal_codes s ON s.code = o.signal_code
       WHERE COALESCE(o.prospect_id, '') = ''
       ORDER BY o.company_id, o.signal_code, o.observed_at, o.id`).all()
    const latest = new Map()
    for (const o of obs) {
      const k = `${o.company_id}\u0000${o.code}`
      const prev = latest.get(k)
      if (!prev || prev.at !== o.observed_at) latest.set(k, { at: o.observed_at, rows: [o] })
      else prev.rows.push(o)
    }
    const signals = new Map()
    for (const { rows } of latest.values()) {
      const pos = rows.filter((o) => (o.value_text ?? '') !== '' || Number(o.value_num) > 0)
      if (!pos.length) continue
      const values = [...new Set(pos.map((o) => (o.value_text ?? '') !== '' ? String(o.value_text) : Number(o.value_num) === 1 ? '' : String(o.value_num)))].filter(Boolean)
      const list = signals.get(pos[0].company_id) ?? []
      list.push({ code: pos[0].code, label: pos[0].label, value: values.join(', ').slice(0, 300), evidence_url: str(pos.find((o) => o.evidence_url)?.evidence_url) })
      signals.set(pos[0].company_id, list)
    }

    const companies = db.prepare(`SELECT id, name, domain, website, description, industry, company_size, location, updated_at FROM companies`).all()
      .map((c) => ({ ...c, id: str(c.id), website: str(c.website) || (c.domain ? `https://${c.domain}` : ''), updated_at: isoUtc(c.updated_at), signals: (signals.get(c.id) ?? []).slice(0, 40) }))

    const prospects = db.prepare(`SELECT id, company_id, first_name, last_name, title, email, email_status, linkedin_url, status, score,
        personalization_notes, ${pick('prospects', 'timezone')}, updated_at FROM prospects`).all()
      .map((p) => ({ ...p, id: str(p.id), company_id: str(p.company_id), updated_at: isoUtc(p.updated_at) }))

    const outbox = db.prepare(`SELECT id, prospect_id, conversation_id, step, kind, to_email, subject, body, status, send_at, sent_at, error,
        created_at, updated_at FROM outbox ORDER BY created_at DESC LIMIT 100000`).all()
      .map((o) => ({ ...o, id: str(o.id), prospect_id: str(o.prospect_id), conversation_id: str(o.conversation_id),
        send_at: isoUtc(o.send_at), sent_at: isoUtc(o.sent_at), created_at: isoUtc(o.created_at), updated_at: isoUtc(o.updated_at) }))

    const conversations = db.prepare(`SELECT id, prospect_id, channel, thread_json, intent, stage, status, updated_at FROM conversations
        ORDER BY updated_at DESC LIMIT 20000`).all()
      .map(({ thread_json, ...c }) => {
        let thread = []
        try { const t = JSON.parse(thread_json || '[]'); if (Array.isArray(t)) thread = t } catch { /* keep empty */ }
        return { ...c, id: str(c.id), prospect_id: str(c.prospect_id), updated_at: isoUtc(c.updated_at),
          thread: thread.slice(-100).map((m) => ({ sender: m?.sender === 'prospect' ? 'prospect' : 'yung', content: str(m?.content), timestamp: isoUtc(m?.timestamp) ?? '' })) }
      })

    let sendingPaused = false
    try { sendingPaused = Boolean(db.prepare(`SELECT value FROM settings WHERE key = 'sending_paused'`).get()?.value) } catch { /* older schema */ }

    // Pipeline numbers (Yung's view) for the funnel.
    const verified = prospects.filter((p) => p.email_status === 'verified').length
    const emailed = new Set(outbox.filter((o) => o.status === 'sent' && o.kind !== 'reply').map((o) => o.prospect_id)).size
    const replied = new Set(conversations.filter((c) => c.thread.some((m) => m.sender === 'prospect')).map((c) => c.prospect_id)).size
    const interested = new Set(conversations.filter((c) => c.intent === 'interested' || ['presenting', 'negotiating', 'closing', 'closed_won'].includes(c.stage)).map((c) => c.prospect_id)).size
    const stats = { companies: companies.length, prospects: prospects.length, verified, emailed, replied, interested }
    const today = {
      drafts_waiting: outbox.filter((o) => o.status === 'pending_review' && o.kind !== 'reply').length,
      replies_waiting: outbox.filter((o) => o.status === 'pending_review' && o.kind === 'reply').length,
      approved_queued: outbox.filter((o) => o.status === 'approved').length,
    }
    return { rows: { companies, prospects, outbox, conversations }, sendingPaused, stats, today }
  } finally {
    db.close()
  }
}

// ------------------------------------------------------------------ cache ---
const fingerprint = (row) => createHash('sha256').update(JSON.stringify(row)).digest('base64url').slice(0, 22)

function loadCache() {
  if (forceFull) return emptyCache()
  try {
    const c = JSON.parse(readFileSync(CACHE_PATH, 'utf8'))
    if (c && c.syncKeyHint === SYNC_KEY.slice(-6) && TABLES.every((t) => c[t] && typeof c[t] === 'object')) return c
  } catch { /* first run */ }
  return emptyCache()
}
function emptyCache() {
  return { syncKeyHint: SYNC_KEY.slice(-6), companies: {}, prospects: {}, outbox: {}, conversations: {} }
}
function saveCache(c) {
  mkdirSync(dirname(CACHE_PATH), { recursive: true })
  const tmp = `${CACHE_PATH}.tmp`
  writeFileSync(tmp, JSON.stringify(c))
  renameSync(tmp, CACHE_PATH)
}

// ------------------------------------------------------------------- push ---
/** Push once; returns true when every changed row has been sent. */
async function push(snapshot, status, cache, allowResend = true) {
  const ids = {}
  const changed = {}
  const sentHashes = {}
  let budget = MAX_PUSH_BYTES
  let complete = true
  for (const t of TABLES) {
    const rows = snapshot.rows[t]
    ids[t] = rows.map((r) => r.id)
    changed[t] = []
    sentHashes[t] = {}
    for (const r of rows) {
      const h = fingerprint(r)
      if (cache[t][r.id] === h) continue
      const size = Buffer.byteLength(JSON.stringify(r))
      if (changed[t].length >= MAX_ROWS[t] || size > budget) { complete = false; continue }
      budget -= size
      changed[t].push(r)
      sentHashes[t][r.id] = h
    }
  }
  const payload = {
    yung: { running: status.running, sending_paused: snapshot.sendingPaused, error: status.error ?? '' },
    stats: snapshot.stats,
    today: snapshot.today,
    ids,
    ...changed,
  }
  const counts = await rpc('yung_sync_push', { p_key: SYNC_KEY, p_payload: payload })

  for (const t of TABLES) {
    const keep = new Set(ids[t])
    for (const id of Object.keys(cache[t])) if (!keep.has(id)) delete cache[t][id]
    Object.assign(cache[t], sentHashes[t])
    // OPS has a different number of rows than Yung (reset, rejected ids…):
    // forget what we think it has so the next push resends everything.
    if (counts && typeof counts[t] === 'number' && counts[t] !== new Set(ids[t].filter((id) => id && id.length <= 64)).size && complete && allowResend) {
      cache[t] = {}
      complete = false
    }
  }
  saveCache(cache)
  log(`pushed ${TABLES.map((t) => `${t} ${ids[t].length} (${changed[t].length} changed)`).join(', ')}${complete ? '' : ' — more to send'}`)
  return complete
}

// ------------------------------------------------------------------ cycle ---
async function cycle() {
  const token = readToken()
  const status = { running: false, error: '' }
  let decisions = null
  if (!token) {
    warnOnce('dashboard', 'Start `yung dashboard` first (no dashboard token yet). Pushing data; decisions wait.')
    status.error = 'Yung dashboard is not running; decisions wait until it is.'
  } else {
    const st = await yung('/api/yung/status', token)
    if (!st) {
      warnOnce('dashboard', 'Start `yung dashboard` first. Pushing data; decisions wait until it is up.')
      status.error = 'Yung dashboard is not running; decisions wait until it is.'
    } else if (st.status === 401 || st.status === 403) {
      warnOnce('token', 'Yung refused the dashboard token. Restart `yung dashboard`.')
      status.error = 'Yung refused the sync script; decisions wait.'
    } else {
      clearWarn('dashboard')
      clearWarn('token')
      status.running = st.json?.running === true
      decisions = await applyDecisions(token)
    }
  }

  const snapshot = await readSnapshot()
  const cache = loadCache()
  forceFull = false
  let complete = await push(snapshot, status, cache)
  let resent = false
  if (decisions && (decisions.applied || decisions.failed || decisions.left)) {
    log(`decisions: ${decisions.applied} applied, ${decisions.failed} refused by Yung${decisions.left ? `, ${decisions.left} waiting` : ''}`)
  }
  // Large first sync: keep going (the database allows a push every 15 s).
  while (!complete) {
    await sleep(16_000)
    // A count mismatch triggers at most one full resend per cycle.
    complete = await push(snapshot, status, cache, !resent)
    resent = true
  }
  // Decisions still waiting in OPS after this sync (unknown if Yung's dashboard was down).
  return decisions ? decisions.left : null
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function explain(e) {
  if (e instanceof Fatal) return e.message
  if (e?.code === 'OT401') return 'OPS rejected the sync key. Create a new one in Settings → Yung and update YUNG_SYNC_KEY in .env.local.'
  if (e?.code === 'OT409') return 'OPS says the last push was too recent; waiting.'
  if (e?.name === 'TimeoutError' || e?.cause?.code === 'ENOTFOUND' || e?.cause?.code === 'ECONNREFUSED') return 'Could not reach OPS (Supabase). Check the internet connection.'
  return `Sync failed: ${String(e?.message ?? e).slice(0, 200)}`
}

async function main() {
  if (args.has('--dry-run')) {
    if (!existsSync(DB_PATH)) { console.error(`[yung-sync] Yung's database was not found under YUNG_DIR (${YUNG_DIR})`); process.exit(1) }
    const snap = await readSnapshot()
    const bytes = Buffer.byteLength(JSON.stringify(snap.rows))
    log(`dry run: ${TABLES.map((t) => `${t} ${snap.rows[t].length}`).join(', ')}; ${Math.round(bytes / 1024)} KB`)
    log(`stats ${JSON.stringify(snap.stats)} waiting ${JSON.stringify(snap.today)}`)
    const sig = snap.rows.companies.reduce((n, c) => n + c.signals.length, 0)
    log(`${sig} positive signals across companies`)
    return
  }
  try {
    checkConfig()
  } catch (e) {
    console.error(`[yung-sync] Not configured:\n  - ${e.message}\nSee docs/YUNG_SYNC.md.`)
    process.exit(1)
  }
  log(ONCE ? 'one sync' : `syncing every ${INTERVAL_S}s (Ctrl+C to stop)`)
  let lastError = ''
  let left = null
  for (;;) {
    try {
      left = await cycle()
      lastError = ''
    } catch (e) {
      const msg = explain(e)
      if (ONCE) { console.error(`[yung-sync] ${msg}`); process.exit(1) }
      if (msg !== lastError) log(msg) // once per distinct problem, not every cycle
      lastError = msg
    }
    if (ONCE) return
    const why = await waitForNextSync(left)
    if (why) log(why)
  }
}

/** Wait for the next sync: the interval, or sooner when OPS asks (Sync now / new approvals). */
async function waitForNextSync(left) {
  const started = Date.now()
  await sleep(MIN_GAP_S * 1000)
  // Decisions still queued after the last sync (e.g. Yung's dashboard is down)
  // wait for the interval; only new ones trigger an early sync.
  let seen = left
  while (Date.now() - started < INTERVAL_S * 1000) {
    try {
      const r = await rpc('yung_sync_poll', { p_key: SYNC_KEY })
      if (r?.sync_requested) return 'Sync now pressed in OPS'
      const n = Number(r?.decisions) || 0
      if (seen !== null && n > seen) return 'new decision in OPS'
      seen = seen === null ? n : Math.min(seen, n)
    } catch {
      // Offline, or an older OPS without the check: just wait for the interval.
    }
    await sleep(POLL_S * 1000)
  }
  return ''
}

main()
