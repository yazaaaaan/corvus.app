// Webhook signatures (Standard Webhooks, as Dodo Payments sends them).  Tags: BILLING SEC-INPUT
import { describe, expect, it, vi } from 'vitest'
import { createHmac } from 'node:crypto'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/server-env', () => ({ serverEnv: () => ({ DODO_MODE: 'test', DODO_PRODUCT_STARTER: 'pdt_s', DODO_PRODUCT_AGENCY: 'pdt_a' }) }))
const { verifyWebhook, planForProduct } = await import('@/lib/billing/dodo')

const raw = Buffer.from('a-very-secret-signing-key-32bytes!!')
const secret = `whsec_${raw.toString('base64')}`
const sign = (id: string, ts: string, body: string, key = raw) => `v1,${createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64')}`
const now = 1_800_000_000_000
const ts = String(now / 1000)
const body = '{"type":"subscription.active","data":{"subscription_id":"sub_1"}}'

describe('verifyWebhook', () => {
  it('accepts a correct signature, including among several', () => {
    expect(verifyWebhook({ id: 'msg_1', timestamp: ts, signature: sign('msg_1', ts, body) }, body, secret, now)).toBe(true)
    expect(verifyWebhook({ id: 'msg_1', timestamp: ts, signature: `v1,AAAA ${sign('msg_1', ts, body)}` }, body, secret, now)).toBe(true)
  })
  it('rejects a changed body, a wrong key, a different id or missing headers', () => {
    expect(verifyWebhook({ id: 'msg_1', timestamp: ts, signature: sign('msg_1', ts, body) }, body.replace('sub_1', 'sub_2'), secret, now)).toBe(false)
    expect(verifyWebhook({ id: 'msg_1', timestamp: ts, signature: sign('msg_1', ts, body, Buffer.from('another-key')) }, body, secret, now)).toBe(false)
    expect(verifyWebhook({ id: 'msg_2', timestamp: ts, signature: sign('msg_1', ts, body) }, body, secret, now)).toBe(false)
    expect(verifyWebhook({ id: null, timestamp: ts, signature: sign('msg_1', ts, body) }, body, secret, now)).toBe(false)
    expect(verifyWebhook({ id: 'msg_1', timestamp: ts, signature: sign('msg_1', ts, body).replace('v1,', 'v2,') }, body, secret, now)).toBe(false)
  })
  it('rejects replays older (or newer) than 5 minutes', () => {
    const old = String(now / 1000 - 301)
    expect(verifyWebhook({ id: 'msg_1', timestamp: old, signature: sign('msg_1', old, body) }, body, secret, now)).toBe(false)
    const future = String(now / 1000 + 301)
    expect(verifyWebhook({ id: 'msg_1', timestamp: future, signature: sign('msg_1', future, body) }, body, secret, now)).toBe(false)
  })
})

describe('planForProduct', () => {
  it('maps only our two products', () => {
    expect(planForProduct('pdt_s')).toBe('starter')
    expect(planForProduct('pdt_a')).toBe('agency')
    expect(planForProduct('pdt_other')).toBeNull()
    expect(planForProduct(undefined)).toBeNull()
  })
})
