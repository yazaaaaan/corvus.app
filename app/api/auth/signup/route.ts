// POST /api/auth/signup — public. A new company's founder enters their name,
// work email and company name; we email a confirmation link that opens
// "Create your company" (create_my_company). The company starts a 30-day
// free trial with AI on.
// Same guards as /api/auth/link: same-origin only, limits stored in the
// database per network and per email, and every answer takes ~1.5 s.
// Tags: FR-001 SEC-ABUSE SEC-CSRF
import { after, NextResponse, type NextRequest } from 'next/server'
import { createHmac } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { publicEnv } from '@/lib/env'
import { isSameOrigin } from '@/lib/api/origin'
import { rateLimit } from '@/lib/api/rate-limit'
import { appOrigin, serverEnv } from '@/lib/server-env'
import { LINK_LIMITS } from '@/lib/auth/access'

export const dynamic = 'force-dynamic'

const MIN_RESPONSE_MS = 1500

const body = z.object({
  email: z.email().max(320).transform((e) => e.trim().toLowerCase()),
  full_name: z.string().trim().min(1).max(120),
  company_name: z.string().trim().min(1).max(120),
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
  if (!parsed.success) return reply({ status: 'error', message: 'Enter your name, a valid work email and your company name.' }, 422)
  const { email, full_name, company_name } = parsed.data

  const key = serverEnv().SUPABASE_SERVICE_ROLE_KEY
  if (!key) return reply({ status: 'error', message: 'Sign-up is not available right now.' }, 503)
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0]!.trim() || 'unknown'
  if (!rateLimit(`signup:ip:${ip}`, 5) || !rateLimit(`signup:email:${email}`, 3)) return reply(BLOCKED, 429)

  const hash = (v: string) => createHmac('sha256', key).update(`auth-link:${v}`).digest('hex')
  const ipHash = hash(`ip:${ip}`)
  const emailHash = hash(`email:${email}`)
  const admin = createAdminClient()
  const record = (outcome: 'sent' | 'blocked') => after(async () => {
    const { error } = await admin.rpc('record_auth_link_attempt', { p_ip_hash: ipHash, p_email_hash: emailHash, p_outcome: outcome, p_email: email, p_reason: 'signup' })
    if (error) console.error('[signup] record failed:', error.code)
  })

  const [{ data: usage }, { data: profile }, { data: memberships }] = await Promise.all([
    admin.rpc('auth_link_usage', { p_ip_hash: ipHash, p_email_hash: emailHash }),
    admin.from('profiles').select('user_id').eq('email', email).maybeSingle<{ user_id: string }>(),
    admin.from('memberships').select('status, profile:profiles!inner(email)').eq('profile.email', email).returns<{ status: string }[]>(),
  ])
  const u = (usage as { ip_attempts: number; email_attempts: number }[] | null)?.[0]
  if (u && (u.ip_attempts >= LINK_LIMITS.perNetwork || u.email_attempts >= LINK_LIMITS.perEmail)) {
    record('blocked')
    return reply(BLOCKED, 429)
  }
  // Already on a team: sign in instead (their own company comes from there later).
  if (memberships?.length) return reply({ status: 'exists', message: 'This email already has an account. Sign in instead.' })

  const { error: recErr } = await admin.rpc('record_signup', { p_email: email, p_company_name: company_name })
  if (recErr) return reply({ status: 'error', message: 'We couldn’t start your sign-up. Try again in a minute.' }, 502)

  const callback = new URL('/auth/callback', appOrigin())
  callback.searchParams.set('next', '/onboarding')
  const { error } = profile
    ? await createClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
        .auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: callback.toString() } })
    : await admin.auth.admin.inviteUserByEmail(email, { redirectTo: callback.toString(), data: { full_name } })
  record('sent')
  if (error) {
    console.error('[signup] send failed:', error.status, error.code)
    return error.status === 429
      ? reply({ status: 'rate_limited', message: 'Too many emails were sent recently. Wait a few minutes and try again.' }, 429)
      : reply({ status: 'error', message: 'We couldn’t send the email right now. Try again in a minute.' }, 502)
  }
  return reply({ status: 'sent' })
}
