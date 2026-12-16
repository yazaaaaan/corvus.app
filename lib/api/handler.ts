// One wrapper for every route handler so security controls can't be forgotten:
//   * CSRF: mutating requests must be same-origin AND application/json  [SEC-CSRF]
//   * request body size cap + JSON parse + Zod validation             [SEC-INPUT]
//   * authentication via validated Supabase session                    [FR-001]
//   * best-effort per-user rate limit                                  [SEC-ABUSE]
//   * uniform, non-leaky error responses; server logs without secrets  [SEC-ERRORS]
//   * after a successful change: send queued push/email in the background [FR-008]
// Authorization itself lives in the database (RLS + RPC checks).       [§3.2]
import 'server-only'
import { after, NextResponse, type NextRequest } from 'next/server'
import type { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { ApiError, fromDbError } from '@/lib/api/errors'
import { isSameOrigin } from '@/lib/api/origin'
import { rateLimit } from '@/lib/api/rate-limit'
import { serverEnv } from '@/lib/server-env'
import { deliverPending } from '@/lib/notifications/worker'

const MAX_BODY_BYTES = 64 * 1024
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

type Supabase = Awaited<ReturnType<typeof createClient>>
type Ctx<P, B> = { req: NextRequest; params: P; body: B; user: { id: string }; supabase: Supabase }

type Options<S extends z.ZodType | undefined> = {
  body?: S
  /** Requests per minute per user for this route (default 120). */
  limit?: number
  /** Largest request body in bytes (default 64 KB). */
  maxBytes?: number
}

export function route<P extends Record<string, string>, S extends z.ZodType | undefined = undefined>(
  options: Options<S>,
  fn: (ctx: Ctx<P, S extends z.ZodType ? z.output<S> : undefined>) => Promise<unknown>,
) {
  return async (req: NextRequest, context: { params: Promise<P> }) => {
    try {
      if (MUTATING.has(req.method)) {
        const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
        if (!isSameOrigin(req.headers.get('origin'), req.headers.get('sec-fetch-site'), serverEnv().APP_URL, host)) {
          throw new ApiError(403, 'forbidden', 'Cross-site request rejected.')
        }
        if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
          throw new ApiError(415 as number, 'bad_request', 'Content-Type must be application/json.')
        }
      }

      const supabase = await createClient()
      // Signature-verified JWT (local check against cached JWKS, see proxy.ts).
      const { data: auth } = await supabase.auth.getClaims()
      if (!auth?.claims.sub) throw new ApiError(401, 'unauthenticated', 'Sign in required.')
      const user = { id: auth.claims.sub }

      if (!rateLimit(`${user.id}:${req.method}:${new URL(req.url).pathname.split('/').slice(0, 3).join('/')}`, options.limit ?? 120)) {
        throw new ApiError(429, 'rate_limited', 'Too many requests. Slow down and try again shortly.')
      }

      let body: unknown = undefined
      if (options.body) {
        const raw = MUTATING.has(req.method) ? await readBody(req, options.maxBytes ?? MAX_BODY_BYTES) : Object.fromEntries(new URL(req.url).searchParams)
        const parsed = options.body.safeParse(raw)
        if (!parsed.success) {
          throw new ApiError(422, 'validation', 'Some input is invalid.', parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })))
        }
        body = parsed.data
      }

      const params = await context.params
      const result = await fn({ req, params, body: body as never, user, supabase })
      // Task/report changes queue notifications in the same transaction; deliver
      // them now (after the response is sent) instead of waiting for the cron.
      if (MUTATING.has(req.method) && serverEnv().SUPABASE_SERVICE_ROLE_KEY) {
        after(() => deliverPending().catch((e) => console.error('[notify] delivery failed:', (e as Error).message)))
      }
      if (result instanceof Response) return result
      return NextResponse.json({ data: result ?? null })
    } catch (e) {
      const err = e instanceof ApiError ? e : fromDbError(e as { code?: string })
      if (err.status >= 500) {
        // Log the code + message only (never request bodies, tokens or cookies).
        console.error('[api]', req.method, new URL(req.url).pathname, (e as { code?: string })?.code, (e as Error)?.message)
      }
      return NextResponse.json(
        { error: { code: err.code, message: err.message, details: err.details } },
        { status: err.status },
      )
    }
  }
}

async function readBody(req: NextRequest, maxBytes: number): Promise<unknown> {
  const declared = Number(req.headers.get('content-length') ?? '0')
  if (declared > maxBytes) throw new ApiError(413, 'bad_request', 'Request body too large.')
  const text = await req.text()
  if (text.length > maxBytes) throw new ApiError(413, 'bad_request', 'Request body too large.')
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new ApiError(400, 'bad_request', 'Malformed JSON.')
  }
}

/** Throw the mapped error if a Supabase call failed; otherwise return data. */
export function unwrap<T>(res: { data: T | null; error: { code?: string; message?: string } | null }): T {
  if (res.error) throw fromDbError(res.error)
  return res.data as T
}
