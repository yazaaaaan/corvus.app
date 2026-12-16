// POST /api/meetings/link — admin: connect this company's own Calendly with a
// personal access token. The token is checked with Calendly first, then kept
// encrypted in Supabase Vault (connect_calendly), never sent back to anyone.
// DELETE disconnects it; meetings already fetched stay.
// Tags: MEETINGS SEC-AUTHZ SEC-SECRETS (admin re-checked in the database)
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { ApiError } from '@/lib/api/errors'
import { checkCalendlyToken, syncCalendly } from '@/lib/meetings/sync'
import { calendlyConnectSchema } from '@/lib/validation/schemas'

export const POST = route<Record<string, never>, typeof calendlyConnectSchema>({ body: calendlyConnectSchema, limit: 6 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  const check = await checkCalendlyToken(body.token)
  if (!check.ok) throw new ApiError(422, 'validation', check.error)
  unwrap(await supabase.rpc('connect_calendly', { p_organization_id: ctx.organization.id, p_token: body.token, p_account_name: check.accountName }))
  return await syncCalendly(ctx.organization.id)
})

export const DELETE = route({ limit: 6 }, async ({ supabase }) => {
  const ctx = await apiContext(['admin'])
  unwrap(await supabase.rpc('disconnect_calendly', { p_organization_id: ctx.organization.id }))
  return { ok: true }
})
