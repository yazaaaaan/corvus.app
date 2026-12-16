// POST /api/notifications/deliver — called every minute by the database
// scheduler (pg_cron) when something is due, e.g. an email fallback for an
// alert no device showed. Public on purpose: it only sends deliveries that
// are already due (claimed with row locks), so calling it early or often
// cannot send anything extra. Rate-limited per instance.  Tags: FR-008 FR-015
import { NextResponse } from 'next/server'
import { deliverPending } from '@/lib/notifications/worker'
import { rateLimit } from '@/lib/api/rate-limit'
import { serverEnv } from '@/lib/server-env'

export const dynamic = 'force-dynamic'

export async function POST() {
  if (!serverEnv().SUPABASE_SERVICE_ROLE_KEY || !rateLimit('notifications:deliver', 6)) return new NextResponse(null, { status: 204 })
  try {
    await deliverPending()
  } catch (e) {
    console.error('[deliver] failed:', (e as Error).message)
  }
  return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
}
