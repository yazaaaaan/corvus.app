// Gemini: busy or limited models are retried, then swapped for a fallback.  Tags: CONTENT LEADS
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const { FALLBACKS, modelChain, retryKind } = await import('@/lib/linkedin/ai')

describe('retryKind', () => {
  it('retries busy models once, moves on for limits and timeouts, stops otherwise', () => {
    expect(retryKind(503, false)).toBe('same')
    expect(retryKind(500, false)).toBe('same')
    expect(retryKind(429, false)).toBe('other')
    expect(retryKind(404, false)).toBe('other')
    expect(retryKind(0, true)).toBe('other')
    expect(retryKind(400, false)).toBeNull()
    expect(retryKind(401, false)).toBeNull()
  })
})

describe('FALLBACKS', () => {
  it('gives every model we use two other models to try', () => {
    for (const m of ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']) {
      expect(FALLBACKS[m]).toHaveLength(2)
      expect(FALLBACKS[m]).not.toContain(m)
    }
  })
})

describe('modelChain', () => {
  it('never lets Scout’s DMs fall back to the light model', () => {
    expect(modelChain('gemini-3.8-flash', true)).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash'])
    expect(modelChain('gemini-3.6-flash', true)).toEqual(['gemini-3.6-flash', 'gemini-3.8-flash'])
    expect(modelChain('gemini-3.8-flash', false)).toContain('gemini-3.5-flash-lite')
  })
})
