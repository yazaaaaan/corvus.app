// PATCH /api/team/members/:userId — change role and/or deactivate/reactivate.
// DELETE — remove a deactivated member from the Team list (history is kept).
// Tags: FR-002 §3.2 "deactivated users must lose access"
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { requireUuid } from '@/lib/api/params'
import { memberUpdateSchema } from '@/lib/validation/schemas'

export const PATCH = route<{ userId: string }, typeof memberUpdateSchema>({ body: memberUpdateSchema, limit: 30 }, async ({ params, body, supabase }) => {
  const ctx = await apiContext(['admin'])
  const userId = requireUuid(params.userId)
  let result: unknown = null
  if (body.role) {
    result = unwrap(await supabase.rpc('set_member_role', { p_organization_id: ctx.organization.id, p_user_id: userId, p_role: body.role }))
  }
  if (body.status) {
    result = unwrap(await supabase.rpc('set_member_status', { p_organization_id: ctx.organization.id, p_user_id: userId, p_status: body.status }))
  }
  return result
})

export const DELETE = route<{ userId: string }>({ limit: 30 }, async ({ params, supabase }) => {
  const ctx = await apiContext(['admin'])
  return unwrap(await supabase.rpc('remove_member', { p_organization_id: ctx.organization.id, p_user_id: requireUuid(params.userId) }))
})
