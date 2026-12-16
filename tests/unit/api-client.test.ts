// Browser API helper: a request that never answers ends with a clear message
// instead of leaving its button busy forever.  Tags: UX-STATES
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/client/api'

afterEach(() => vi.unstubAllGlobals())

describe('api()', () => {
  it('gives every request a time limit', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ data: 1 }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    expect(await api('/api/x')).toEqual({ ok: true, data: 1 })
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('a timed-out request says so', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('timed out', 'TimeoutError') }))
    const r = await api('/api/x')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.message).toMatch(/took too long/)
  })

  it('other failures stay a network error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    const r = await api('/api/x')
    expect(!r.ok && r.message).toMatch(/Network error/)
  })
})
