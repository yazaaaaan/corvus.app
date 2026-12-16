// POST /api/meetings/sync — admin/reviewer "Sync now": fetch Calendly immediately.
// { if_stale: true } (sent when Meetings opens) skips it if the last sync is under 2 minutes old.
// Tags: MEETINGS SEC-AUTHZ
import { route } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { ApiError } from '@/lib/api/errors'
import { syncCalendly } from '@/lib/meetings/sync'
import { meetingSyncSchema } from '@/lib/validation/schemas'

const STALE_MS = 2 * 60_000

export const POST = route<Record<string, never>, typeof meetingSyncSchema>({ body: meetingSyncSchema, limit: 12 }, async ({ body }) => {
  const ctx = await apiContext(['admin', 'reviewer'])
  const r = await syncCalendly(ctx.organization.id, { minAgeMs: body.if_stale ? STALE_MS : 0 })
  if (!r.ok) throw new ApiError(502, 'server_error', r.error)
  return r
})
