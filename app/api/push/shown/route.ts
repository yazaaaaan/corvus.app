// POST /api/push/shown — the service worker displayed a push alert. Carries the
// per-alert token from the push payload instead of a sign-in cookie, so the
// receipt still counts when the phone's session has expired (otherwise an
// unneeded fallback email goes out). Only marks that one alert as shown.
// Tags: FR-008 §13
import { NextResponse, type NextRequest } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { serverEnv } from '@/lib/server-env'
import { rateLimit } from '@/lib/api/rate-limit'
import { receiptToken } from '@/lib/notifications/worker'

export const dynamic = 'force-dynamic'

const schema = z.object({ id: z.uuid(), receipt: z.string().min(20).max(100) })

export async function POST(req: NextRequest) {
  const env = serverEnv()
  const done = new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  if (!env.SUPABASE_SERVICE_ROLE_KEY || !env.VAPID_PRIVATE_KEY || !rateLimit('push:shown', 600)) return done
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return done
  const expected = Buffer.from(receiptToken(env, parsed.data.id))
  const given = Buffer.from(parsed.data.receipt)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return done
  const { error } = await createAdminClient().rpc('mark_notification_shown_signed', { p_id: parsed.data.id })
  if (error) console.error('[push/shown] failed:', error.code)
  return done
}
