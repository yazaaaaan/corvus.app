// POST /api/auth/join — public. Anyone can ask to join the Atmors workspace:
// name, email and an optional note. The request waits for the team owner, who
// approves it on the Team page; approval emails them a sign-in link and they
// join as a member. Nothing is emailed and no account is made at this step.
// Same guards as /api/auth/link: same-origin only, limits stored in the
// database per network and per email, and every answer takes ~1.5 s.
// Tags: FR-001 SEC-ABUSE SEC-CSRF
import { after, NextResponse, type NextRequest } from 'next/server'
import { createHmac } from 'node:crypto'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { isSameOrigin } from '@/lib/api/origin'
import { rateLimit } from '@/lib/api/rate-limit'
import { serverEnv } from '@/lib/server-env'
import { LINK_LIMITS } from '@/lib/auth/access'

export const dynamic = 'force-dynamic'

const MIN_RESPONSE_MS = 1500

const body = z.object({
  email: z.email().max(320).transform((e) => e.trim().toLowerCase()),
  full_name: z.string().trim().min(1).max(120),
  note: z.string().trim().max(500).optional().default(''),
}).strict()

const BLOCKED = { status: 'rate_limited', message: 'Too many attempts from this network. Try again in an hour.' }

export async function POST(req: NextRequest) {
  const started = Date.now()
  const reply = async (data: Record<string, unknown>, status = 200) => {
    const wait = MIN_RESPONSE_MS - (Date.now() - started)
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
  }

  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  if (!isSameOrigin(req.headers.get('origin'), req.headers.get('sec-fetch-site'), serverEnv().APP_URL, host)) {
    return reply({ status: 'error', message: 'Cross-site request rejected.' }, 403)
  }
  const parsed = body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return reply({ status: 'error', message: 'Enter your name and a valid email (the note can be up to 500 characters).' }, 422)
  const { email, full_name, note } = parsed.data

  const key = serverEnv().SUPABASE_SERVICE_ROLE_KEY
  if (!key) return reply({ status: 'error', message: 'Requests are not available right now.' }, 503)
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0]!.trim() || 'unknown'
  if (!rateLimit(`join:ip:${ip}`, 5) || !rateLimit(`join:email:${email}`, 3)) return reply(BLOCKED, 429)

  const hash = (v: string) => createHmac('sha256', key).update(`auth-link:${v}`).digest('hex')
  const ipHash = hash(`ip:${ip}`)
  const emailHash = hash(`email:${email}`)
  const admin = createAdminClient()
  const record = (outcome: 'checked' | 'blocked') => after(async () => {
    const { error } = await admin.rpc('record_auth_link_attempt', { p_ip_hash: ipHash, p_email_hash: emailHash, p_outcome: outcome, p_email: email, p_reason: 'join_request' })
    if (error) console.error('[join-request] record failed:', error.code)
  })

  const { data: usage } = await admin.rpc('auth_link_usage', { p_ip_hash: ipHash, p_email_hash: emailHash })
  const u = (usage as { ip_attempts: number; email_attempts: number }[] | null)?.[0]
  if (u && (u.ip_attempts >= LINK_LIMITS.perNetwork || u.email_attempts >= LINK_LIMITS.perEmail)) {
    record('blocked')
    return reply(BLOCKED, 429)
  }

  const { data, error } = await admin.rpc('record_join_request', { p_email: email, p_full_name: full_name, p_note: note })
  record('checked')
  if (error) {
    console.error('[join-request] failed:', error.code)
    return reply({ status: 'error', message: 'We couldn’t send your request. Try again in a minute.' }, 502)
  }
  const status = data as 'requested' | 'member' | 'invited' | 'unavailable'
  if (status === 'member') return reply({ status: 'exists', message: 'This email is already on the team. Sign in instead.' })
  if (status === 'invited') return reply({ status: 'exists', message: 'You’ve already been invited. Sign in with this email to join.' })
  if (status === 'unavailable') return reply({ status: 'error', message: 'Requests are not open right now.' }, 503)
  return reply({ status: 'requested' })
}
