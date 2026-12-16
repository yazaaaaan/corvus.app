// GET /api/cron/notifications — daily notification jobs (digests, nudges).
// Called by the database scheduler (pg_cron, token kept in Supabase Vault and
// checked inside the database), or with a bearer CRON_SECRET (constant-time).
// Works on any host: no platform cron needed.  Tags: FR-015 §13 SEC-SECRETS
import { NextResponse, type NextRequest } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { serverEnv } from '@/lib/server-env'
import { createAdminClient } from '@/lib/supabase/admin'
import { runNotificationJobs } from '@/lib/notifications/worker'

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
  try {
    return NextResponse.json({ data: await runNotificationJobs() }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error('[cron] notification jobs failed:', (e as Error).message)
    return NextResponse.json({ error: { code: 'server_error', message: 'Job failed' } }, { status: 500 })
  }
}
