// GET /api/cron/calendly — scheduled Calendly fetch for every linked company. Called every 30 seconds by
// the database scheduler (pg_cron, token kept in Supabase Vault), plus the
// daily Vercel Cron and optional GitHub Actions schedule (Bearer CRON_SECRET,
// compared in constant time). New bookings are alerted by push + email, so they
// arrive even when nobody has OPS open.  Tags: MEETINGS FR-008 SEC-SECRETS
import { NextResponse, type NextRequest } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { serverEnv } from '@/lib/server-env'
import { createAdminClient } from '@/lib/supabase/admin'
import { syncAllCalendly } from '@/lib/meetings/sync'
import { deliverPending } from '@/lib/notifications/worker'

export const dynamic = 'force-dynamic'

function matchesCronSecret(token: string, secret: string | undefined) {
  if (!secret) return false
  const a = Buffer.from(token)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** The database scheduler's token (checked inside the database; never logged). */
async function matchesSchedulerToken(token: string) {
  if (token.length < 32 || token.length > 200 || !serverEnv().SUPABASE_SERVICE_ROLE_KEY) return false
  const { data, error } = await createAdminClient().rpc('calendly_cron_token_ok', { p_token: token })
  return !error && data === true
}

export async function GET(req: NextRequest) {
  const header = req.headers.get('authorization')
  const token = header?.startsWith('Bearer ') ? header.slice(7) : ''
  if (!token || !(matchesCronSecret(token, serverEnv().CRON_SECRET) || (await matchesSchedulerToken(token)))) {
    return NextResponse.json({ error: { code: 'unauthenticated', message: 'Unauthorized' } }, { status: 401 })
  }
  const result = await syncAllCalendly()
  // New-booking alerts were queued by the sync; send them now (push + email).
  if (result.new) await deliverPending().catch((e) => console.error('[calendly] delivery failed:', (e as Error).message))
  return NextResponse.json({ data: result }, { status: result.ok ? 200 : 502, headers: { 'Cache-Control': 'no-store' } })
}
