// Scout's model race: a slow model is overtaken by the stand-in after the
// head start, the loser is cancelled, and a fast answer never starts a race.
// Gemini is simulated (no network).  Tags: LEADS
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/server-env', () => ({ serverEnv: () => ({ GEMINI_API_KEY: 'test-key-0123456789abcdef' }) }))

const delays: Record<string, number> = {}
const calls: string[] = []
const aborted: string[] = []

vi.mock('@google/genai', () => {
  class ApiError extends Error { status: number; constructor(o: { message: string; status: number }) { super(o.message); this.status = o.status } }
  class GoogleGenAI {
    models = {
      generateContent: ({ model, config }: { model: string; config: { abortSignal: AbortSignal } }) => new Promise((resolve, reject) => {
        calls.push(model)
        const t = setTimeout(() => resolve({ text: `from ${model}` }), delays[model] ?? 10)
        config.abortSignal.addEventListener('abort', () => { clearTimeout(t); aborted.push(model); const e = new Error('aborted'); e.name = 'AbortError'; reject(e) })
      }),
    }
  }
  return { ApiError, GoogleGenAI, ThinkingLevel: { MINIMAL: 'MINIMAL', LOW: 'LOW' } }
})

const { ask, markModel, healthyFirst, keyFor, keyForRoute } = await import('@/lib/linkedin/ai')
const opts = { maxTokens: 100, timeoutMs: 5_000, topModelsOnly: true, hedgeMs: 50 }

beforeEach(() => { ['gemini-3.8-flash', 'gemini-3.6-flash'].forEach((m) => { markModel(m, 'ok'); markModel(m, 'ok', Date.now(), 'other') }); calls.length = 0; aborted.length = 0; for (const k of Object.keys(delays)) delete delays[k] })

describe('hedged ask', () => {
  it('takes the stand-in when the first model is slow, and cancels the slow one', async () => {
    delays['gemini-3.8-flash'] = 2_000
    delays['gemini-3.6-flash'] = 20
    const started = Date.now()
    const r = await ask('gemini-3.8-flash', 'sys', [{ role: 'user', text: 'hi' }], opts)
    expect(r).toEqual({ ok: true, text: 'from gemini-3.6-flash' })
    expect(Date.now() - started).toBeLessThan(500)
    expect(aborted).toContain('gemini-3.8-flash')
  })
  it('does not start a race when the first model answers within the head start', async () => {
    delays['gemini-3.8-flash'] = 10
    const r = await ask('gemini-3.8-flash', 'sys', [{ role: 'user', text: 'hi' }], opts)
    expect(r).toEqual({ ok: true, text: 'from gemini-3.8-flash' })
    expect(calls).toEqual(['gemini-3.8-flash'])
  })
  it('never uses the light model for Scout', async () => {
    delays['gemini-3.8-flash'] = 2_000
    delays['gemini-3.6-flash'] = 2_000
    await ask('gemini-3.8-flash', 'sys', [{ role: 'user', text: 'hi' }], { ...opts, timeoutMs: 300 }).catch(() => null)
    expect(calls).not.toContain('gemini-3.5-flash-lite')
  })
})

describe('busy models', () => {
  it('asks a model that just said busy last, and forgives it after a success or 90 s', async () => {
    markModel('gemini-3.8-flash', 503)
    const r = await ask('gemini-3.8-flash', 'sys', [{ role: 'user', text: 'hi' }], opts)
    expect(r).toEqual({ ok: true, text: 'from gemini-3.6-flash' })
    expect(calls[0]).toBe('gemini-3.6-flash')
    expect(healthyFirst(['gemini-3.8-flash', 'gemini-3.6-flash'], Date.now() + 91_000)).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash'])
    markModel('gemini-3.8-flash', 'ok')
    expect(healthyFirst(['gemini-3.8-flash', 'gemini-3.6-flash'])).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash'])
  })
})

describe('two keys', () => {
  const both = { GEMINI_API_KEY: 'm'.repeat(30), GEMINI_OTHER_API_KEY: 'o'.repeat(30) }
  it('sends low-priority work (Audit, Content) to the other key, Scout to the main one', () => {
    expect(keyFor(true, both)).toBe('other')
    expect(keyFor(false, both)).toBe('main')
  })
  it('other companies never use Scout’s key: shared work goes to the other key or nowhere', () => {
    expect(keyForRoute({ kind: 'shared' }, false, both)).toBe('other')
    expect(keyForRoute({ kind: 'shared' }, true, both)).toBe('other')
    expect(keyForRoute({ kind: 'shared' }, false, { GEMINI_API_KEY: 'm'.repeat(30) })).toBeNull()
    expect(keyForRoute({ kind: 'house' }, false, both)).toBe('main')
    expect(keyForRoute(undefined, true, both)).toBe('other')
    expect(keyForRoute({ kind: 'own', orgId: 'org-1', apiKey: 'k'.repeat(39) }, false, both)).toBe('own:org-1')
  })
  it('falls back to the main key when there is no other key, and to nothing when neither is set', () => {
    expect(keyFor(true, { GEMINI_API_KEY: 'm'.repeat(30) })).toBe('main')
    expect(keyFor(false, { GEMINI_OTHER_API_KEY: 'o'.repeat(30) })).toBeNull()
  })
  it('tracks a used-up limit per key, so the other key’s 429 never moves Scout’s models', () => {
    markModel('gemini-3.6-flash', 429, Date.now(), 'other')
    expect(healthyFirst(['gemini-3.6-flash', 'gemini-3.8-flash'], Date.now(), 'other')).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash'])
    expect(healthyFirst(['gemini-3.6-flash', 'gemini-3.8-flash'], Date.now(), 'main')).toEqual(['gemini-3.6-flash', 'gemini-3.8-flash'])
  })
})

describe('shared busy memory', () => {
  it('an overloaded model is skipped on every key, and a model that loses a race by being slow goes to the back', async () => {
    markModel('gemini-3.8-flash', 503, Date.now(), 'main')
    expect(healthyFirst(['gemini-3.8-flash', 'gemini-3.6-flash'], Date.now(), 'other')).toEqual(['gemini-3.6-flash', 'gemini-3.8-flash'])
    markModel('gemini-3.8-flash', 'ok')
    delays['gemini-3.8-flash'] = 2_000
    delays['gemini-3.6-flash'] = 20
    await ask('gemini-3.8-flash', 'sys', [{ role: 'user', text: 'hi' }], opts)
    expect(healthyFirst(['gemini-3.8-flash', 'gemini-3.6-flash'])).toEqual(['gemini-3.6-flash', 'gemini-3.8-flash'])
  })
})
