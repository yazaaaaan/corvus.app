// Tags: SEC-CSRF SEC-INPUT SEC-ERRORS SEC-ABUSE (PRD §17.1 unit tests)
import { describe, expect, it } from 'vitest'
import { isSameOrigin } from '@/lib/api/origin'
import { fromDbError } from '@/lib/api/errors'
import { rateLimit } from '@/lib/api/rate-limit'
import { csvCell, toCsv } from '@/lib/reports/csv'
import { describeSupabaseKey } from '@/lib/supabase/key-info'
import { attachmentSchema, commentSchema, inviteSchema, passwordSchema, safeFilename, safeNextPath, submitSchema, createTaskSchema, isoDate } from '@/lib/validation/schemas'

describe('CSRF origin check', () => {
  const app = 'https://ops.example.com'
  it('accepts same origin', () => expect(isSameOrigin('https://ops.example.com', 'same-origin', app)).toBe(true))
  it('rejects other origins', () => {
    expect(isSameOrigin('https://evil.example', 'cross-site', app)).toBe(false)
    expect(isSameOrigin('https://ops.example.com.evil.io', null, app)).toBe(false)
    expect(isSameOrigin('http://ops.example.com', null, app)).toBe(false) // scheme downgrade
  })
  it('rejects same-site subdomains', () => expect(isSameOrigin('https://blog.example.com', 'same-site', app)).toBe(false))
  it('rejects missing origin unless browser says same-origin', () => {
    expect(isSameOrigin(null, null, app)).toBe(false)
    expect(isSameOrigin(null, 'same-origin', app)).toBe(true)
  })
  it('rejects garbage', () => expect(isSameOrigin('null', null, app)).toBe(false))
  it('accepts the host the request was sent to even if APP_URL differs', () => {
    expect(isSameOrigin('https://atmorsops-seven.vercel.app', 'same-origin', 'https://atmors-ops.vercel.app', 'atmorsops-seven.vercel.app')).toBe(true)
    expect(isSameOrigin('https://atmorsops-seven.vercel.app', 'same-origin', 'not a url', 'atmorsops-seven.vercel.app')).toBe(true)
  })
  it('still rejects a foreign origin when only the host matches', () => {
    expect(isSameOrigin('https://evil.example', 'cross-site', app, 'ops.example.com')).toBe(false)
    expect(isSameOrigin('https://evil.example', null, app, 'ops.example.com')).toBe(false)
    expect(isSameOrigin('https://ops.example.com.evil.io', null, app, 'ops.example.com')).toBe(false)
  })
})

describe('open-redirect guard', () => {
  it.each(['//evil.com', 'https://evil.com', '/\\evil.com', 'javascript:alert(1)', '/ok\r\nSet-Cookie: x', ''])('rejects %j', (v) =>
    expect(safeNextPath(v)).toBe('/'))
  it('keeps safe relative paths', () => expect(safeNextPath('/tasks/123?x=1')).toBe('/tasks/123?x=1'))
})

describe('input validation', () => {
  it('only https deliverable links (no javascript:/data:/http:)', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,<script>', 'http://x.com', 'ftp://x']) {
      expect(submitSchema.safeParse({ deliverable_url: url }).success).toBe(false)
    }
    expect(submitSchema.safeParse({ deliverable_url: 'https://github.com/x/pull/1' }).success).toBe(true)
  })
  it('deliverable_link comments require a URL', () => {
    expect(commentSchema.safeParse({ body: 'x', kind: 'deliverable_link' }).success).toBe(false)
  })
  it('rejects oversized and empty titles', () => {
    expect(createTaskSchema.safeParse({ title: ' ', planned_date: '2026-01-01' }).success).toBe(false)
    expect(createTaskSchema.safeParse({ title: 'x'.repeat(201), planned_date: '2026-01-01' }).success).toBe(false)
  })
  it('rejects impossible dates', () => {
    expect(isoDate.safeParse('2026-02-30').success).toBe(false)
    expect(isoDate.safeParse('2026-13-01').success).toBe(false)
    expect(isoDate.safeParse('2026-02-28').success).toBe(true)
  })
  it('client cannot smuggle privileged fields (stripped by schema)', () => {
    const parsed = createTaskSchema.parse({ title: 't', planned_date: '2026-01-01', status: 'approved', approved_by: 'x', organization_id: 'y' } as never)
    expect(parsed).not.toHaveProperty('status')
    expect(parsed).not.toHaveProperty('approved_by')
    expect(parsed).not.toHaveProperty('organization_id')
  })
  it('attachment path must be org/task/uuid/name without traversal', () => {
    const base = { filename: 'a.pdf', content_type: 'application/pdf', size_bytes: 10 }
    const u = '0b6f3d8e-1c2a-4f5b-9a7e-3d2c1b0a9f8e'
    expect(attachmentSchema.safeParse({ ...base, storage_path: `${u}/${u}/${u}/a.pdf` }).success).toBe(true)
    expect(attachmentSchema.safeParse({ ...base, storage_path: `${u}/${u}/../a.pdf` }).success).toBe(false)
    expect(attachmentSchema.safeParse({ ...base, storage_path: `${u}/${u}/${u}/..` }).success).toBe(false)
    expect(attachmentSchema.safeParse({ ...base, content_type: 'text/html', storage_path: `${u}/${u}/${u}/a.html` }).success).toBe(false)
    expect(attachmentSchema.safeParse({ ...base, size_bytes: 11 * 1024 * 1024, storage_path: `${u}/${u}/${u}/a.pdf` }).success).toBe(false)
  })
  it('sanitizes filenames', () => {
    expect(safeFilename('../../etc/passwd')).not.toContain('/')
    expect(safeFilename('..hidden')).toBe('hidden')
    expect(safeFilename('<script>.pdf')).toBe('_script_.pdf')
    expect(safeFilename('')).toBe('file')
  })
  it('normalizes invite emails', () => expect(inviteSchema.parse({ email: 'A@B.CO' }).email).toBe('a@b.co'))
  it('password policy rejects weak passwords and accepts a passphrase', () => {
    for (const bad of ['short1', 'aaaaaaaaaaaa', 'password1234', ' leading-space-pass', 'x'.repeat(73)]) {
      expect(passwordSchema.safeParse(bad).success).toBe(false)
    }
    expect(passwordSchema.safeParse('river-lamp-orbit-73').success).toBe(true)
  })
})

describe('error mapping never leaks internals', () => {
  it('maps app codes with their user-facing message', () => {
    const e = fromDbError({ code: 'OT409', message: 'only submitted tasks can be approved' })
    expect([e.status, e.code, e.message]).toEqual([409, 'conflict', 'only submitted tasks can be approved'])
  })
  it('hides raw postgres messages', () => {
    const e = fromDbError({ code: '42501', message: 'permission denied for table tasks' })
    expect(e.status).toBe(403)
    expect(e.message).not.toContain('table')
  })
  it('unknown errors become generic 500', () => {
    const e = fromDbError({ code: 'XX000', message: 'internal: connection string postgres://user:pass@...' })
    expect(e.status).toBe(500)
    expect(e.message).not.toContain('postgres')
  })
})

describe('CSV export (FR-016)', () => {
  it('neutralizes spreadsheet formulas and escapes quotes/newlines', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`)
    expect(csvCell('+1')).toBe("'+1")
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)")
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"')
    expect(csvCell(null)).toBe('')
    expect(toCsv(['a', 'b'], [[1, 'x,y']])).toBe('a,b\r\n1,"x,y"\r\n')
  })
})

describe('Supabase key diagnostics never reveal the key', () => {
  const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.c2lnbmF0dXJl`
  it('identifies the key kind', () => {
    expect(describeSupabaseKey(jwt('service_role'))).toBe('service_role key')
    expect(describeSupabaseKey(jwt('anon'))).toMatch(/^ANON key/)
    expect(describeSupabaseKey('sb_secret_abc123')).toMatch(/^secret key/)
    expect(describeSupabaseKey('sb_publishable_abc123')).toMatch(/^PUBLISHABLE/)
    expect(describeSupabaseKey(undefined)).toBe('missing')
  })
  it('output never contains the key material', () => {
    for (const k of [jwt('anon'), 'sb_secret_SUPERSECRETVALUE', 'garbage-key-value-123']) {
      const out = describeSupabaseKey(k)
      expect(out).not.toContain('SUPERSECRETVALUE')
      expect(out).not.toContain(k)
    }
  })
})

describe('rate limiter', () => {
  it('blocks after the limit within a window and recovers', () => {
    const t = 1_000_000
    for (let i = 0; i < 3; i++) expect(rateLimit('k', 3, t + i)).toBe(true)
    expect(rateLimit('k', 3, t + 10)).toBe(false)
    expect(rateLimit('k', 3, t + 61_000)).toBe(true)
  })
})

describe('sign-in link access', () => {
  const now = new Date('2026-10-25T12:00:00Z')
  const inv = (o: Partial<{ expires_at: string; accepted_at: string | null; revoked_at: string | null }> = {}) =>
    ({ expires_at: '2026-10-30T00:00:00Z', accepted_at: null, revoked_at: null, ...o })
  it('lets active members and people with a live invitation in', async () => {
    const { decideAccess } = await import('@/lib/auth/access')
    expect(decideAccess({ profile: { is_active: true }, memberships: [{ status: 'active' }], invitations: [], now })).toBe('member')
    expect(decideAccess({ profile: null, memberships: [], invitations: [inv()], now })).toBe('invited')
    expect(decideAccess({ profile: { is_active: true }, memberships: [], invitations: [inv()], now })).toBe('invited')
  })
  it('names the reason when someone is turned away', async () => {
    const { decideAccess } = await import('@/lib/auth/access')
    expect(decideAccess({ profile: null, memberships: [], invitations: [], now })).toBe('not_invited')
    expect(decideAccess({ profile: null, memberships: [], invitations: [inv({ expires_at: '2026-10-01T00:00:00Z' })], now })).toBe('invite_expired')
    expect(decideAccess({ profile: null, memberships: [], invitations: [inv({ revoked_at: '2026-10-20T00:00:00Z' })], now })).toBe('invite_expired')
    expect(decideAccess({ profile: { is_active: true }, memberships: [{ status: 'deactivated' }], invitations: [], now })).toBe('deactivated')
    expect(decideAccess({ profile: { is_active: false }, memberships: [{ status: 'active' }], invitations: [inv()], now })).toBe('deactivated')
  })
})
