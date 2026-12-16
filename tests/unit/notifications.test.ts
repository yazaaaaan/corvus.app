// Tags: FR-008 (push + email delivery)
import { describe, expect, it, vi } from 'vitest'
import { createECDH, randomBytes } from 'node:crypto'
import webpush from 'web-push'
import { describeNotification } from '@/lib/notifications/format'
import { pushSubscriptionSchema } from '@/lib/validation/schemas'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('not used in unit tests') } }))
const { configuredChannels } = await import('@/lib/notifications/worker')

describe('notification wording (toast, push, email)', () => {
  it('uses the label, task title and feedback, and links to the task', () => {
    const v = describeNotification({ type: 'changes_requested', task_id: 't1', payload: { title: 'Launch post', feedback: 'Add pricing' } })
    expect(v).toEqual({ title: 'Changes requested on your work', detail: 'Launch post — “Add pricing”', href: '/tasks/t1', highlight: false })
  })
  it('links day notifications to the report and rejects odd dates', () => {
    expect(describeNotification({ type: 'day_closed', task_id: null, payload: { report_date: '2026-10-24' } }).href).toBe('/reports/2026-10-24')
    const refused = describeNotification({ type: 'sign_in_refused', task_id: null, payload: { email: 'x@gmail.com', reason: 'not_invited' } })
    expect(refused).toEqual({ title: 'Someone outside the team tried to sign in', detail: 'x@gmail.com tried to sign in (not invited)', href: '/settings#security', highlight: false })
    expect(describeNotification({ type: 'day_closed', task_id: null, payload: { report_date: '//evil.com' } }).href).toBe('/notifications')
  })
  it('links help notifications to the thread on the Help page', () => {
    const id = '3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f'
    expect(describeNotification({ type: 'help_requested', task_id: null, payload: { help_id: id, title: 'Max: stuck on export' } }))
      .toEqual({ title: 'A teammate asked for your help', detail: 'Max: stuck on export', href: `/help#h-${id}`, highlight: false })
    expect(describeNotification({ type: 'help_replied', task_id: null, payload: { help_id: 'javascript:alert(1)' } }).href).toBe('/notifications')
  })

  it('highlights team meetings and links to them on the Team page', () => {
    const id = '3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f'
    expect(describeNotification({ type: 'meeting_reminder', task_id: null, payload: { meeting_id: id, title: 'Weekly sync · 28 Oct, 15:30' } }))
      .toEqual({ title: 'Team meeting starts in 15 minutes', detail: 'Weekly sync · 28 Oct, 15:30', href: `/team#m-${id}`, highlight: true })
    expect(describeNotification({ type: 'meeting_scheduled', task_id: null, payload: { meeting_id: 'x' } })).toMatchObject({ href: '/notifications', highlight: true })
  })
})

describe('delivery channels', () => {
  const base = { APP_URL: 'https://ops.example.com' }
  it('only claims channels whose provider is configured', () => {
    expect(configuredChannels(base)).toEqual([])
    expect(configuredChannels({ ...base, VAPID_PUBLIC_KEY: 'p'.repeat(87), VAPID_PRIVATE_KEY: 'k'.repeat(43), VAPID_SUBJECT: 'mailto:a@b.c' })).toEqual(['push'])
    expect(configuredChannels({ ...base, VAPID_PUBLIC_KEY: 'p'.repeat(87) })).toEqual([])
    expect(configuredChannels({ ...base, RESEND_API_KEY: 're_x', EMAIL_FROM: 'Ops <ops@example.com>' })).toEqual(['email'])
    expect(configuredChannels({ ...base, NOTIFICATION_WEBHOOK_URL: 'https://hook', NOTIFICATION_WEBHOOK_SECRET: 's'.repeat(16) })).toEqual(['email'])
  })
})

describe('web push', () => {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } }

  it('accepts real browser subscriptions and rejects non-https endpoints', () => {
    expect(pushSubscriptionSchema.safeParse(sub).success).toBe(true)
    expect(pushSubscriptionSchema.safeParse({ ...sub, endpoint: 'http://push.example.com/x' }).success).toBe(false)
  })

  it('encrypts the payload and signs with VAPID', () => {
    const vapid = webpush.generateVAPIDKeys()
    const payload = JSON.stringify({ title: 'You were assigned a task', body: 'Launch post', url: '/tasks/t1', tag: 'n1' })
    const req = webpush.generateRequestDetails(sub, payload, { vapidDetails: { subject: 'mailto:ops@example.com', ...vapid }, TTL: 60 })
    expect(req.headers['Content-Encoding']).toBe('aes128gcm')
    expect(String(req.headers.Authorization)).toMatch(/^vapid t=.+, k=/)
    expect(Buffer.from(req.body as Buffer).includes(Buffer.from('Launch post'))).toBe(false) // ciphertext, not plaintext
  })
})
