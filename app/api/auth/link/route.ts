// POST /api/auth/link — public. Checks the email against the team (members and
// pending invitations) and, if allowed, sends the sign-in link from the server.
// Unknown, expired or removed addresses get a specific message instead.
// This intentionally reveals whether an address is on the team (product
// decision), so it is guarded against bulk probing:
//  * limits stored in the database (shared by every server instance),
//  * a network that tries several unknown emails is locked out for an hour,
//  * admins are alerted when many unknown emails are tried (DB function),
//  * every answer takes the same ~1.5s, so scripts are slow and can't time it
//    (lookups run in parallel and logging happens after the reply, so the
//    real work stays well under that).
// Emails/IPs are stored as keyed hashes; refused emails are also kept in full
// for the admin-only Sign-in security list (7 days).
// Forgot password (`reset`): members get a 6-digit code by email to set a new
// password on the login page (needs the app's Resend email); without Resend
// they get a sign-in link that opens straight on "set a new password".
// Tags: FR-001 SEC-ABUSE SEC-CSRF
import { after, NextResponse, type NextRequest } from 'next/server'
import { createHmac } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { deliverPending } from '@/lib/notifications/worker'
import { createAdminClient } from '@/lib/supabase/admin'
import { publicEnv } from '@/lib/env'
import { isSameOrigin } from '@/lib/api/origin'
import { rateLimit } from '@/lib/api/rate-limit'
import { appOrigin, serverEnv } from '@/lib/server-env'
import { safeNextPath } from '@/lib/validation/schemas'
import { ACCESS_MESSAGE, ACCESS_TITLE, LINK_LIMITS, decideAccess } from '@/lib/auth/access'

export const dynamic = 'force-dynamic'

const MIN_RESPONSE_MS = 1500

const body = z.object({
  email: z.email().max(320).transform((e) => e.trim().toLowerCase()),
  next: z.string().max(500).optional(),
  check_only: z.boolean().optional(),
  reset: z.boolean().optional(),
})

const BLOCKED = { status: 'rate_limited', message: 'Too many attempts from this network. Try again in an hour, or ask your admin.' }

export async function POST(req: NextRequest) {
  const started = Date.now()
  // Same answer time whatever the outcome.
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
  if (!parsed.success) return reply({ status: 'error', message: 'Enter a valid email address.' }, 422)
  const { email, next, check_only, reset } = parsed.data

  const key = serverEnv().SUPABASE_SERVICE_ROLE_KEY
  if (!key) return reply({ status: 'error', message: 'Sign-in links are not available right now.' }, 503)
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0]!.trim() || 'unknown'
  // Cheap per-instance first line; the database limits below are the real ones.
  if (!rateLimit(`auth-link:ip:${ip}`, 10) || !rateLimit(`auth-link:email:${email}`, 5)) return reply(BLOCKED, 429)

  const hash = (v: string) => createHmac('sha256', key).update(`auth-link:${v}`).digest('hex')
  const ipHash = hash(`ip:${ip}`)
  const emailHash = hash(`email:${email}`)
  const admin = createAdminClient()
  // Logged after the response is sent (doesn't add to the wait).
  // A refusal also alerts admins (push/email sent right away).
  const record = (outcome: 'sent' | 'checked' | 'denied' | 'blocked', reason?: string) => after(async () => {
    const { error } = await admin.rpc('record_auth_link_attempt', { p_ip_hash: ipHash, p_email_hash: emailHash, p_outcome: outcome, p_email: email, p_reason: reason ?? null })
    if (error) return console.error('[auth-link] record failed:', error.code)
    if (outcome === 'denied') await deliverPending(admin).catch((e) => console.error('[auth-link] alert delivery failed:', (e as Error).message))
  })

  // All lookups at once: usage limits, profile + memberships (joined), invitations.
  const [{ data: usage }, { data: profile }, { data: memberships }, { data: invitations }] = await Promise.all([
    admin.rpc('auth_link_usage', { p_ip_hash: ipHash, p_email_hash: emailHash }),
    admin.from('profiles').select('user_id,is_active').eq('email', email).maybeSingle<{ user_id: string; is_active: boolean }>(),
    admin.from('memberships').select('status, profile:profiles!inner(email)').eq('profile.email', email)
      .returns<{ status: 'active' | 'deactivated' }[]>(),
    admin.from('invitations').select('expires_at,accepted_at,revoked_at').eq('email', email)
      .returns<{ expires_at: string; accepted_at: string | null; revoked_at: string | null }[]>(),
  ])
  const u = (usage as { ip_attempts: number; email_attempts: number; ip_denied_emails: number }[] | null)?.[0]
  if (u && (u.ip_attempts >= LINK_LIMITS.perNetwork || u.email_attempts >= LINK_LIMITS.perEmail || u.ip_denied_emails >= LINK_LIMITS.unknownEmailsPerNetwork)) {
    record('blocked')
    return reply(BLOCKED, 429)
  }

  const access = decideAccess({ profile, memberships: memberships ?? [], invitations: invitations ?? [] })
  if (access !== 'member' && access !== 'invited') {
    // Asked to join and still waiting: say so instead of "not on the team".
    if (access === 'not_invited' && (await admin.rpc('join_request_pending', { p_email: email })).data === true) {
      record('checked')
      return reply({ status: access, title: 'Waiting for approval', message: 'Your request to join is waiting for approval. You’ll get an email with a sign-in link once it’s approved.' })
    }
    record('denied', access)
    return reply({ status: access, title: ACCESS_TITLE[access], message: ACCESS_MESSAGE[access] })
  }
  if (check_only) {
    record('checked')
    return reply({ status: access })
  }

  const origin = appOrigin()
  const env = serverEnv()
  if (reset && profile && env.RESEND_API_KEY && env.EMAIL_FROM) {
    const sent = await emailResetCode(admin, email, env.RESEND_API_KEY, env.EMAIL_FROM)
    record('sent')
    return sent
      ? reply({ status: 'code_sent' })
      : reply({ status: 'error', message: 'We couldn’t send the code right now. Try again in a minute.' }, 502)
  }
  const callback = new URL('/auth/callback', origin)
  callback.searchParams.set('next', access === 'invited' && (!profile || !memberships?.length) ? '/onboarding' : reset ? '/settings?reset=1' : safeNextPath(next))

  // Existing account → one-time link. Invited but never signed up → (re)send the invitation.
  const { error } = profile
    ? await createClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
        .auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: callback.toString() } })
    : await admin.auth.admin.inviteUserByEmail(email, { redirectTo: callback.toString() })
  record('sent')
  if (error) {
    console.error('[auth-link] send failed:', error.status, error.code)
    return error.status === 429
      ? reply({ status: 'rate_limited', message: 'Too many emails were sent recently. Wait a few minutes, or sign in with your password.' }, 429)
      : reply({ status: 'error', message: 'We couldn’t send the link right now. Try again in a minute.' }, 502)
  }
  return reply({ status: 'sent' })
}

// A one-time code from Supabase Auth (verified in the browser with verifyOtp),
// sent with the app's own email so no Supabase template change is needed.
async function emailResetCode(admin: ReturnType<typeof createAdminClient>, email: string, apiKey: string, from: string) {
  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  const code = data?.properties?.email_otp
  if (error || !code) {
    console.error('[auth-link] reset code failed:', error?.status, error?.code)
    return false
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      from,
      to: [email],
      subject: `${code} is your Corvus code`,
      text: `Your code to set a new password is ${code}\n\nIt works once and expires in 15 minutes. If you didn’t ask for it, ignore this email.`,
      html: `<p style="font:16px system-ui,sans-serif">Your code to set a new password:</p>`
        + `<p style="font:700 28px ui-monospace,monospace;letter-spacing:4px">${code}</p>`
        + `<p style="font:13px system-ui,sans-serif;color:#475569">It works once and expires in 15 minutes. If you didn’t ask for it, ignore this email.</p>`,
    }),
    signal: AbortSignal.timeout(10_000),
    redirect: 'error',
  }).catch(() => null)
  if (!res?.ok) console.error('[auth-link] reset email failed:', res?.status ?? 'network')
  return !!res?.ok
}
