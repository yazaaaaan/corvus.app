// POST /api/push/test — send a test push to the caller's own devices so people
// can confirm alerts arrive with the app closed.  Tags: FR-008
import webpush from 'web-push'
import { route } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { createAdminClient } from '@/lib/supabase/admin'
import { serverEnv } from '@/lib/server-env'
import { configuredChannels } from '@/lib/notifications/worker'

export const POST = route({ limit: 5 }, async ({ user }) => {
  const env = serverEnv()
  if (!configuredChannels(env).includes('push')) throw new ApiError(503, 'server_error', 'Push notifications are not configured on the server yet.')
  webpush.setVapidDetails(env.VAPID_SUBJECT!, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!)
  const admin = createAdminClient()
  const { data } = await admin.rpc('push_targets', { p_user: user.id })
  const targets = (data ?? []) as { endpoint: string; p256dh: string; auth: string }[]
  if (targets.length === 0) throw new ApiError(409, 'conflict', 'No device is registered yet. Turn on pop-ups first.')
  const body = JSON.stringify({ title: 'Test notification', body: 'Pop-ups are working on this device.', url: '/settings', tag: 'test' })
  let sent = 0
  for (const t of targets) {
    try {
      await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, body, { TTL: 300, urgency: 'high', timeout: 10_000 })
      sent++
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) await admin.rpc('remove_push_endpoint', { p_endpoint: t.endpoint })
    }
  }
  return { devices: targets.length, sent }
})
