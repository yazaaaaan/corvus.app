// Outbox worker: reminders + external delivery (Web Push, email) with retries.
// External delivery never affects task state — the task change was already
// committed together with the in-app notification and delivery intent.
// Runs right after each mutating API request (see lib/api/handler.ts) and on
// the scheduled cron as a safety net for retries.
// Tags: FR-008 FR-015 §13 Delivery design, §16 Reliability
import 'server-only'
import { createHmac } from 'node:crypto'
import webpush from 'web-push'
import { createAdminClient } from '@/lib/supabase/admin'
import { serverEnv } from '@/lib/server-env'
import { describeNotification } from '@/lib/notifications/format'

type Claimed = {
  delivery_id: string
  channel: 'email' | 'push'
  attempt_count: number
  recipient_id: string
  recipient_email: string
  notification_id: string
  notification_type: string
  payload: Record<string, unknown>
  task_id: string | null
}
type Admin = ReturnType<typeof createAdminClient>
type Env = ReturnType<typeof serverEnv>

// Look-ahead must cover the gap between cron runs. Vercel Hobby allows one
// run per day (vercel.json: 03:30 UTC = 09:00 IST), so remind 24h ahead; on a
// 5-minute schedule set REMINDER_WINDOW_MINUTES=120.
const REMINDER_WINDOW_MINUTES = Number(process.env.REMINDER_WINDOW_MINUTES) || 24 * 60

export async function runNotificationJobs() {
  const admin = createAdminClient()
  const reminders = await admin.rpc('enqueue_deadline_reminders', { p_window_minutes: REMINDER_WINDOW_MINUTES })
  if (reminders.error) throw new Error(`enqueue_deadline_reminders failed: ${reminders.error.code}`)
  return { reminders: reminders.data as number, ...(await deliverPending(admin)) }
}

/** Channels this deployment can actually send; others stay queued (durable). */
export function configuredChannels(env: Env) {
  const channels: ('push' | 'email')[] = []
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT) channels.push('push')
  if ((env.RESEND_API_KEY && env.EMAIL_FROM) || (env.NOTIFICATION_WEBHOOK_URL && env.NOTIFICATION_WEBHOOK_SECRET)) channels.push('email')
  return channels
}

// Send everything that is due, in parallel batches, until the queue is empty
// (or time runs out — the scheduler picks up the rest within a minute).
const BATCH = 25
const CONCURRENCY = 8
const MAX_RUN_MS = 25_000
const PUSH_TRIES = 3

export async function deliverPending(admin: Admin = createAdminClient()) {
  const env = serverEnv()
  const channels = configuredChannels(env)
  if (channels.length === 0) return { delivered: 0, failed: 0, skipped: 'no provider configured' }
  if (channels.includes('push')) webpush.setVapidDetails(env.VAPID_SUBJECT!, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!)

  const started = Date.now()
  let delivered = 0
  let failed = 0
  while (Date.now() - started < MAX_RUN_MS) {
    const claimed = await admin.rpc('claim_notification_deliveries', { p_limit: BATCH, p_channels: channels })
    if (claimed.error) throw new Error(`claim_notification_deliveries failed: ${claimed.error.code}`)
    const batch = (claimed.data ?? []) as Claimed[]
    if (batch.length === 0) break

    const results = await mapLimit(batch, CONCURRENCY, async (d) => {
      let error: string | null
      try {
        error = d.channel === 'push' ? await sendPush(admin, env, d) : await sendEmail(env, d)
      } catch (e) {
        error = (e as Error).name === 'TimeoutError' ? 'timeout' : 'network error'
      }
      await admin.rpc('complete_notification_delivery', { p_delivery_id: d.delivery_id, p_ok: error === null, p_error: error })
      return error === null
    })
    for (const ok of results) ok ? delivered++ : failed++
    if (batch.length < BATCH) break
  }
  return { delivered, failed }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i]!)
    }
  })
  await Promise.all(workers)
  return out
}

/** Per-alert token the service worker sends back when it shows the alert. */
export function receiptToken(env: Env, notificationId: string) {
  return createHmac('sha256', `push-receipt:${env.VAPID_PRIVATE_KEY ?? ''}`).update(notificationId).digest('base64url')
}

/** Push to every device of the recipient (in parallel). Returns null on success, else an error string. */
async function sendPush(admin: Admin, env: Env, d: Claimed): Promise<string | null> {
  const targets = await admin.rpc('push_targets', { p_user: d.recipient_id })
  if (targets.error) return `push_targets ${targets.error.code}`
  const view = describeNotification({ type: d.notification_type, task_id: d.task_id, payload: d.payload })
  // Encrypted end-to-end to the device (RFC 8291); the push service can't read it.
  const body = JSON.stringify({
    title: view.highlight ? `📅 ${view.title}` : view.title,
    body: view.detail ?? '',
    url: view.href,
    tag: d.notification_id,
    sticky: view.highlight,
    receipt: receiptToken(env, d.notification_id),
  })
  const options = {
    TTL: 24 * 3600,
    // Urgency high: phones in battery-saving mode get it right away instead of in a later batch.
    urgency: 'high' as const,
    // Same topic for every send of this alert: a re-push replaces a copy the
    // push service is still holding for a sleeping phone, so it shows once.
    topic: d.notification_id.replace(/-/g, ''),
    timeout: 10_000,
  }
  const results = await Promise.all(((targets.data ?? []) as { endpoint: string; p256dh: string; auth: string }[]).map(async (t) => {
    let last = 'push network error'
    // A hiccup at the push service (timeout, 429, 5xx) is retried right away
    // for this device only, so one flaky device can't lose the alert.
    for (let attempt = 0; attempt < PUSH_TRIES; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 700 * attempt))
      try {
        await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, body, options)
        return 'sent' as const
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode
        // 404/410: the browser unsubscribed or the app was removed — forget the device.
        if (status === 404 || status === 410) {
          await admin.rpc('remove_push_endpoint', { p_endpoint: t.endpoint })
          return 'gone' as const
        }
        last = status ? `push HTTP ${status}` : 'push network error'
        if (status && status < 500 && status !== 429) break // a request problem; retrying won't help
      }
    }
    return last
  }))
  // Delivered if any device got it, or if there was nothing left to retry.
  const errors = results.filter((r) => r !== 'sent' && r !== 'gone')
  return results.includes('sent') || errors.length === 0 ? null : errors[0]!
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

async function sendEmail(env: Env, d: Claimed): Promise<string | null> {
  // No emoji in the subject: it nudges spam filters (push keeps the 📅).
  const { title, href } = describeNotification({ type: d.notification_type, task_id: d.task_id, payload: d.payload })
  // Minimal content — a link back into the app, no task content (data minimization §15).
  const link = `${env.APP_URL}${href}`

  if (env.RESEND_API_KEY && env.EMAIL_FROM) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Idempotency-Key': d.delivery_id },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [d.recipient_email],
        subject: `${title} · Corvus`,
        // Lets mail clients offer "unsubscribe" instead of "report spam".
        headers: { 'List-Unsubscribe': `<${env.APP_URL}/settings>` },
        text: `${title}\n\nOpen it in Corvus: ${link}\n\nTurn these emails off in Settings: ${env.APP_URL}/settings`,
        html: `<p><img src="${escapeHtml(env.APP_URL)}/brand/logo.png" alt="Atmors" width="56" style="display:block;width:56px;height:auto"></p>`
          + `<p style="font:16px system-ui,sans-serif">${escapeHtml(title)}</p>`
          + `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;background:#1f6f6b;color:#fff;border-radius:8px;text-decoration:none;font:600 15px system-ui,sans-serif">Open in Corvus</a></p>`
          + `<p style="font:13px system-ui,sans-serif;color:#475569">Turn these emails off in <a href="${escapeHtml(env.APP_URL)}/settings">Settings</a>.</p>`,
      }),
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    })
    return res.ok ? null : `Resend HTTP ${res.status}`
  }

  // Generic signed webhook (e.g. a relay to another email provider).
  const body = JSON.stringify({ channel: 'email', to: d.recipient_email, subject: title, link, delivery_id: d.delivery_id })
  const signature = createHmac('sha256', env.NOTIFICATION_WEBHOOK_SECRET!).update(body).digest('hex')
  const res = await fetch(env.NOTIFICATION_WEBHOOK_URL!, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Signature-SHA256': signature, 'Idempotency-Key': d.delivery_id },
    body,
    signal: AbortSignal.timeout(10_000),
    redirect: 'error',
  })
  return res.ok ? null : `HTTP ${res.status}`
}
