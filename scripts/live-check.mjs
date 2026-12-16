// Read-only smoke test of a deployed instance. Safe to run against production:
// it never signs in, never writes data, and needs no secrets.
//
//   node scripts/live-check.mjs https://atmorsops-seven.vercel.app
//
// Tags: AC-12 AC-13 SEC-HEADERS SEC-CSRF SEC-AUTHN (PRD §18.3 monitoring)
const base = (process.argv[2] ?? process.env.APP_URL ?? '').replace(/\/$/, '')
if (!/^https:\/\//.test(base)) {
  console.error('Usage: node scripts/live-check.mjs https://your-app.example')
  process.exit(2)
}

// The host (AppSail) repeats some security headers, which arrive joined as "DENY, DENY".
const only = (h, name) => [...new Set((h.get(name) ?? '').split(',').map((v) => v.trim()))].join(', ')

const results = []
async function check(name, fn) {
  const started = Date.now()
  try {
    await fn()
    results.push({ name, ok: true, ms: Date.now() - started })
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - started, error: e.message })
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const get = (path, init = {}) => fetch(base + path, { redirect: 'manual', ...init })

// ---- availability --------------------------------------------------------
await check('login page loads (200)', async () => {
  const r = await get('/login')
  assert(r.status === 200, `status ${r.status}`)
  const html = await r.text()
  assert(html.includes('type="password"') && html.includes('Email me a sign-in link instead'), 'login form missing')
})

// ---- security headers ----------------------------------------------------
await check('security headers present', async () => {
  const h = (await get('/login')).headers
  const csp = h.get('content-security-policy') ?? ''
  assert(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/.test(csp), 'CSP nonce/strict-dynamic missing')
  assert(csp.includes("frame-ancestors 'none'"), 'frame-ancestors missing')
  assert(csp.includes("object-src 'none'"), 'object-src missing')
  assert(!/unsafe-inline|unsafe-eval/.test(csp), 'unsafe CSP directive in production')
  assert(only(h, 'x-frame-options') === 'DENY', 'X-Frame-Options')
  assert(only(h, 'x-content-type-options') === 'nosniff', 'nosniff')
  assert((h.get('strict-transport-security') ?? '').includes('max-age='), 'HSTS')
  assert(only(h, 'referrer-policy') === 'strict-origin-when-cross-origin', 'Referrer-Policy')
  assert(!h.get('x-powered-by'), 'X-Powered-By leaks framework')
})

await check('every script carries the per-request nonce', async () => {
  const r = await get('/login')
  const nonce = /nonce-([^']+)'/.exec(r.headers.get('content-security-policy') ?? '')?.[1]
  const html = await r.text()
  const total = (html.match(/<script/g) ?? []).length
  const withNonce = (html.match(new RegExp(`<script[^>]*nonce="${nonce}"`, 'g')) ?? []).length
  assert(total > 0 && total === withNonce, `${withNonce}/${total} scripts have the nonce`)
})

await check('nonce is unique per request', async () => {
  const n = async () => /nonce-([^']+)'/.exec((await get('/login')).headers.get('content-security-policy') ?? '')?.[1]
  assert((await n()) !== (await n()), 'nonce reused across requests')
})

// ---- authentication gate (every protected page + API) --------------------
for (const page of ['/', '/dashboard', '/my-work', '/tasks', '/tasks/new', '/approvals', '/reports', '/team', '/docs', '/settings', '/notifications', '/onboarding', '/outreach', '/outreach/log', '/outreach/analysis', '/outreach/ids']) {
  await check(`anonymous ${page} → /login`, async () => {
    const r = await get(page)
    assert([302, 303, 307, 308].includes(r.status), `status ${r.status}`)
    assert((r.headers.get('location') ?? '').includes('/login'), `redirects to ${r.headers.get('location')}`)
  })
}

const UUID = '00000000-0000-4000-8000-000000000000'
for (const [method, path] of [
  ['GET', '/api/me'], ['GET', '/api/tasks'], ['GET', `/api/tasks/${UUID}`], ['GET', '/api/notifications'],
  ['GET', '/api/reports/2026-01-01'], ['GET', '/api/reports/2026-01-01/export'],
  ['POST', '/api/tasks'], ['POST', `/api/tasks/${UUID}/approve`], ['POST', `/api/tasks/${UUID}/submit`],
  ['POST', '/api/reports/2026-01-01/close'], ['POST', '/api/team/invitations'], ['PATCH', `/api/team/members/${UUID}`], ['GET', `/api/docs/${UUID}`], ['POST', '/api/docs'],
  ['POST', '/api/outreach/ids'], ['POST', `/api/outreach/ids/${UUID}/status`], ['POST', '/api/outreach/logs'],
]) {
  await check(`anonymous ${method} ${path} → 401`, async () => {
    const r = await get(path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{}' })
    assert(r.status === 401, `status ${r.status}`)
  })
}

await check('forged session cookie is rejected', async () => {
  const r = await get('/api/me', { headers: { Cookie: 'sb-lwthabhjwmirvhjcsyle-auth-token=base64-eyJhY2Nlc3NfdG9rZW4iOiJmYWtlIn0' } })
  assert(r.status === 401, `status ${r.status}`)
})

// ---- cron endpoint -------------------------------------------------------
await check('cron without secret → 401', async () => assert((await get('/api/cron/notifications')).status === 401, 'not 401'))
await check('cron with wrong secret → 401', async () => {
  const r = await get('/api/cron/notifications', { headers: { Authorization: 'Bearer ' + 'x'.repeat(64) } })
  assert(r.status === 401, `status ${r.status}`)
})

// ---- redirect safety -----------------------------------------------------
for (const next of ['//evil.com', 'https://evil.com', '/\\evil.com']) {
  await check(`auth link cannot redirect to ${next}`, async () => {
    const r = await get(`/auth/confirm?token_hash=invalid&type=email&next=${encodeURIComponent(next)}`)
    const loc = r.headers.get('location') ?? ''
    assert(loc.startsWith(base + '/') && !loc.includes('evil.com'), `redirected to ${loc}`)
  })
}
await check('invalid auth link → /login?error=link', async () => {
  const r = await get('/auth/callback?code=not-a-real-code')
  assert((r.headers.get('location') ?? '').includes('/login?error=link'), `location ${r.headers.get('location')}`)
})
await check('fragment sign-in link → /auth/finish, same site only', async () => {
  const r = await get(`/auth/callback?next=${encodeURIComponent('//evil.com')}`)
  const loc = r.headers.get('location') ?? ''
  assert(loc.startsWith(base + '/auth/finish') && !loc.includes('evil.com'), `location ${loc}`)
})

// ---- information leakage -------------------------------------------------
await check('404 page does not leak stack traces', async () => {
  const r = await get('/login/../../etc/passwd')
  const t = await r.text()
  assert(!/at .*\.js:\d+|node_modules|ECONN|postgres/i.test(t), 'internal details in response')
})
await check('source maps not publicly served', async () => {
  const html = await (await get('/login')).text()
  const js = /src="(\/_next\/static\/[^"]+\.js)"/.exec(html)?.[1]
  if (!js) return
  const r = await get(js + '.map')
  assert(r.status === 404 || r.status === 403, `source map served (${r.status})`)
})

// ---- report --------------------------------------------------------------
const failed = results.filter((r) => !r.ok)
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.ok ? '' : `  — ${r.error}`}`)
console.log(`\n${results.length - failed.length}/${results.length} passed against ${base} at ${new Date().toISOString()}`)
process.exit(failed.length ? 1 : 0)
