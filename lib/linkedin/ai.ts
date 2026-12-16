// Gemini calls for Scout, Content and Audit, on the key the company's route allows.
// Server only: the key stays on the server. Google's models get busy at times
// (503 "high demand") or hit a free-tier limit (429), so a call that fails
// that way is retried once on the same model and then on the next model in
// FALLBACKS, within one time budget. Errors come back as a short, safe reason;
// nothing about prospects or posts is logged.  Tags: LEADS CONTENT SEC-SECRETS SEC-ERRORS
import 'server-only'
import { ApiError as GoogleApiError, GoogleGenAI, ThinkingLevel } from '@google/genai'
import { serverEnv } from '@/lib/server-env'

export type Turn = { role: 'user' | 'assistant'; text: string }
export type AskResult = { ok: true; text: string } | { ok: false; status: number; message: string }

/** Who stands in when a model is busy, rate-limited or unavailable (each has its own capacity and free quota). */
export const FALLBACKS: Record<string, string[]> = {
  'gemini-3.8-flash': ['gemini-3.6-flash', 'gemini-3.5-flash-lite'],
  'gemini-3.6-flash': ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
  'gemini-3.5-flash-lite': ['gemini-3.6-flash', 'gemini-3.8-flash'],
}
const RETRY_PAUSE_MS = 1500
/** Lighter, lower-quality models: fine for reading pages, never for writing DMs. */
const LIGHT_MODELS = new Set(['gemini-3.5-flash-lite'])
const MIN_ATTEMPT_MS = 10_000

/**
 * Two keys, two free quotas (each Google project has its own daily limit):
 * GEMINI_API_KEY is Scout's; GEMINI_OTHER_API_KEY, when set, carries every
 * low-priority job (Audit, Content) so they can never use up Scout's share.
 */
export type KeyName = 'main' | 'other' | `own:${string}`
const clients = new Map<KeyName, GoogleGenAI>()
const ownKeys = new Map<KeyName, string>()

/**
 * Whose key pays for a call (lib/ai/usage.ts decides per company):
 *  - house: Atmors. Scout on GEMINI_API_KEY, low-priority work on GEMINI_OTHER_API_KEY.
 *  - shared: other companies within their monthly limit. Only GEMINI_OTHER_API_KEY,
 *    never Scout's key.
 *  - own: a company's own Gemini key.
 */
export type AiRoute = { kind: 'house' } | { kind: 'shared' } | { kind: 'own'; orgId: string; apiKey: string }

export function keyForRoute(route: AiRoute | undefined, low: boolean, env: { GEMINI_API_KEY?: string; GEMINI_OTHER_API_KEY?: string } = serverEnv()): KeyName | null {
  if (!route || route.kind === 'house') return keyFor(low, env)
  if (route.kind === 'shared') return env.GEMINI_OTHER_API_KEY ? 'other' : null
  const name: KeyName = `own:${route.orgId}`
  if (ownKeys.get(name) !== route.apiKey) { ownKeys.set(name, route.apiKey); clients.delete(name) }
  return name
}

/** Which key a call uses: low-priority work goes to the other key when there is one. */
export function keyFor(low: boolean, env: { GEMINI_API_KEY?: string; GEMINI_OTHER_API_KEY?: string } = serverEnv()): KeyName | null {
  if (low && env.GEMINI_OTHER_API_KEY) return 'other'
  return env.GEMINI_API_KEY ? 'main' : null
}

function client(key: KeyName) {
  let c = clients.get(key)
  if (!c) {
    const env = serverEnv()
    c = new GoogleGenAI({ apiKey: (key === 'other' ? env.GEMINI_OTHER_API_KEY : key === 'main' ? env.GEMINI_API_KEY : ownKeys.get(key))! })
    clients.set(key, c)
  }
  return c
}

// A model that just said "busy" (or hung) is asked last for a while: when
// Gemini 3.8 is overloaded it can hang for a minute before failing, so every
// draft would otherwise wait out the hedge head start first. The server is one
// long-lived process, so everyone shares what one request learned.
const BUSY_MS = 90_000
const LIMITED_MS = 5 * 60_000
const busyUntil = new Map<string, number>()

// A used-up daily limit (429) belongs to one key's project; an overloaded or
// hanging model (5xx, too slow) is overloaded for every key.
export function markModel(model: string, status: number | 'ok', now = Date.now(), key: KeyName = 'main') {
  if (status === 'ok') { busyUntil.delete(`${key}:${model}`); busyUntil.delete(`*:${model}`) }
  else if (status === 429) busyUntil.set(`${key}:${model}`, now + LIMITED_MS)
  else if (status === 503 || status === 504 || status === 500 || status === 502) busyUntil.set(`*:${model}`, now + BUSY_MS)
}

/** Same models, but any that are known to be busy right now go to the back. */
export function healthyFirst(models: string[], now = Date.now(), key: KeyName = 'main') {
  const busy = (m: string) => Math.max(busyUntil.get(`${key}:${m}`) ?? 0, busyUntil.get(`*:${m}`) ?? 0) > now
  return [...models.filter((m) => !busy(m)), ...models.filter(busy)]
}

export function geminiReady() {
  return Boolean(serverEnv().GEMINI_API_KEY)
}

type Attempt = AskResult | { ok: false; status: number; message: string; next: 'same' | 'other' }

/** What to do after a failed call: try the same model again, move to another, or stop. */
export function retryKind(status: number, timedOut: boolean): 'same' | 'other' | null {
  if (timedOut) return 'other'
  if (status === 503 || status === 500 || status === 502 || status === 504) return 'same'
  if (status === 429 || status === 404) return 'other'
  return null
}

type Thinking = 'minimal' | 'low'

/** The model, then its stand-ins; with topOnly the lighter models are left out. */
export function modelChain(model: string, topOnly: boolean) {
  return [model, ...(FALLBACKS[model] ?? [])].filter((m, i) => i === 0 || !topOnly || !LIGHT_MODELS.has(m))
}

type CallOpts = { json?: Record<string, unknown>; maxTokens: number; thinking?: Thinking; key?: KeyName }

async function askOnce(model: string, system: string, turns: Turn[], opts: CallOpts, timeoutMs: number, cancel?: AbortSignal): Promise<Attempt> {
  const key = opts.key ?? 'main'
  const call = (thinking: Thinking | null) => client(key).models.generateContent({
    model,
    contents: turns.map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.text }] })),
    config: {
      systemInstruction: system,
      maxOutputTokens: opts.maxTokens,
      ...(thinking ? { thinkingConfig: { thinkingLevel: thinking === 'minimal' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW } } : {}),
      ...(opts.json ? { responseMimeType: 'application/json', responseJsonSchema: opts.json } : {}),
      abortSignal: cancel ? AbortSignal.any([AbortSignal.timeout(timeoutMs), cancel]) : AbortSignal.timeout(timeoutMs),
    },
  })
  try {
    // Minimal thinking answers fastest (Scout's short DMs). A model that
    // doesn't take that setting is asked again with its default.
    const res = await call(opts.thinking ?? 'low').catch((e) => {
      if (e instanceof GoogleApiError && e.status === 400 && /thinking/i.test(e.message)) return call(null)
      throw e
    })
    const text = res.text ?? ''
    if (!text.trim()) {
      const reason = res.promptFeedback?.blockReason ?? res.candidates?.[0]?.finishReason ?? 'empty reply'
      return { ok: false, status: 422, message: `Gemini returned nothing (${reason}).` }
    }
    markModel(model, 'ok', Date.now(), key)
    return { ok: true, text }
  } catch (e) {
    if (e instanceof GoogleApiError) {
      const why = `${e.status}: ${e.message.slice(0, 200)}`
      console.error('[gemini] API error', model, e.status)
      markModel(model, e.status, Date.now(), key)
      const next = retryKind(e.status, false)
      if (e.status === 401 || e.status === 403) {
        return key.startsWith('own:')
          ? { ok: false, status: 503, message: 'Gemini rejected your company’s key. Check it, or add a new one, in Settings → AI.' }
          : { ok: false, status: 503, message: `Gemini rejected the key (${why}). Check GEMINI_API_KEY in the AppSail settings.` }
      }
      if (next) return { ok: false, status: e.status, message: why, next }
      return { ok: false, status: 502, message: `Gemini had a problem (${why}). Try again.` }
    }
    const timedOut = (e as Error)?.name === 'AbortError' || (e as Error)?.name === 'TimeoutError'
    if (timedOut && !cancel?.aborted) markModel(model, 504, Date.now(), key) // hung (not the loser of a race we cancelled)
    console.error('[gemini] request failed', model, (e as Error)?.name)
    return { ok: false, status: timedOut ? 504 : 502, message: timedOut ? 'Gemini took too long.' : 'Couldn’t reach Gemini.', next: 'other' }
  }
}

/**
 * Race two strong models: ask `a`; if it hasn't answered after `hedgeMs`
 * (or fails first), ask `b` too, take whichever answers first and cancel the
 * other. A slow model then costs at most `hedgeMs` instead of a whole timeout.
 */
function hedged(a: string, b: string, hedgeMs: number, system: string, turns: Turn[], opts: CallOpts, timeoutMs: number): Promise<Attempt> {
  return new Promise((resolve) => {
    const controllers: AbortController[] = []
    let done = false
    let running = 0
    let startedB = false
    let lastFail: Attempt | null = null
    const finish = (r: Attempt) => {
      if (done) return
      done = true
      clearTimeout(timer)
      controllers.forEach((c) => c.abort()) // stop the loser (the winner has already answered)
      resolve(r)
    }
    const launch = (model: string) => {
      const c = new AbortController()
      controllers.push(c)
      running += 1
      void askOnce(model, system, turns, opts, timeoutMs, c.signal).then((r) => {
        running -= 1
        if (done) return
        if (r.ok && model === b && running > 0) markModel(a, 504, Date.now(), opts.key) // a was still thinking: too slow right now
        if (r.ok || !('next' in r)) return finish(r)
        lastFail = r
        if (!startedB) { startedB = true; clearTimeout(timer); launch(b) } // first one failed fast: go now
        else if (running === 0) finish(lastFail)
      })
    }
    const timer = setTimeout(() => { if (!done && !startedB) { startedB = true; launch(b) } }, hedgeMs)
    launch(a)
  })
}

/**
 * Ask a Gemini model; `json` asks for JSON matching that JSON Schema (the
 * caller still validates it). Busy or limited models are swapped for a
 * fallback, within a time budget.
 *
 * Priority (Scout is the business-critical user of Gemini; Content yields):
 *  - 'high' (default, Scout): a busy model is swapped for the next one at
 *    once, no pause; budget 1.3× `timeoutMs`.
 *  - 'low' (Audit, Content): a busy model gets one more try after a short
 *    pause before swapping. With GEMINI_OTHER_API_KEY set these run on that
 *    key's own quota; without it they share Scout's key, so a daily-limit
 *    error (429) stops instead of moving on and burning Scout's quota.
 */
export async function ask(model: string, system: string, turns: Turn[], opts: { json?: Record<string, unknown>; maxTokens: number; timeoutMs: number; priority?: 'high' | 'low'; thinking?: Thinking; topModelsOnly?: boolean; hedgeMs?: number; key?: KeyName; route?: AiRoute }): Promise<AskResult> {
  const low = opts.priority === 'low'
  const key = keyForRoute(opts.route, low)
  if (!key) {
    return opts.route?.kind === 'shared'
      ? { ok: false, status: 503, message: 'Shared AI isn’t available right now. Add your own Gemini key in Settings → AI to keep going.' }
      : { ok: false, status: 503, message: 'Gemini isn’t set up yet: add GEMINI_API_KEY in the AppSail settings, then redeploy.' }
  }
  const ownQuota = key !== 'main' // Scout's quota isn't at stake on any other key
  opts = { ...opts, key } as typeof opts
  // Hosts that cut requests off (AppSail: 30 s) set REQUEST_BUDGET_MS so every
  // Gemini call, races and fallbacks included, ends in time with a clear answer.
  const budget = Number(process.env.REQUEST_BUDGET_MS) || 0
  const own = Math.round(opts.timeoutMs * (low ? 1.5 : 1.3))
  const deadline = Date.now() + (budget > 0 ? Math.min(own, budget) : own)
  if (budget > 0) opts = { ...opts, timeoutMs: Math.min(opts.timeoutMs, budget) }
  // Writing that people read (Scout's DMs) never falls back to the lighter Flash-Lite model.
  const models = healthyFirst(modelChain(model, opts.topModelsOnly ?? false), Date.now(), key)
  let last: Attempt | null = null
  let start = 0
  // Scout: race the first two models instead of waiting out a slow one.
  if (opts.hedgeMs && models.length >= 2) {
    const r = await hedged(models[0]!, models[1]!, opts.hedgeMs, system, turns, opts, Math.min(opts.timeoutMs, deadline - Date.now()))
    if (r.ok || !('next' in r)) return r
    last = r
    start = 2
  }
  for (let m = start; m < models.length; m++) {
    for (let tryNo = 0; tryNo < 2; tryNo++) {
      const left = deadline - Date.now()
      if (left < MIN_ATTEMPT_MS) break
      const r = await askOnce(models[m]!, system, turns, opts, Math.min(opts.timeoutMs, left))
      if (r.ok || !('next' in r)) return r
      last = r
      if (low && !ownQuota && r.status === 429) {
        return { ok: false, status: 429, message: 'Gemini’s free daily limit is used up on this model. This waits so Scout keeps its share; try again after 1:30 pm IST, when Google resets it.' }
      }
      if (r.next === 'other' || !low) break // next model at once (always, for Scout)
      await new Promise((ok) => setTimeout(ok, RETRY_PAUSE_MS)) // Content: one more go on this model
    }
  }
  const s = last?.status ?? 503
  if (s === 429) return { ok: false, status: 429, message: 'Gemini’s free daily limit is used up on every model we can use. Google resets it at 1:30 pm IST.' }
  if (s === 504) return { ok: false, status: 504, message: 'Gemini took too long. Try again.' }
  if (opts.topModelsOnly) return { ok: false, status: 503, message: 'Gemini’s best models are busy right now, so Scout waited instead of writing a weaker message. Try again in a minute.' }
  return { ok: false, status: 503, message: 'Gemini is very busy right now (every model we tried). Try again in a minute.' }
}
