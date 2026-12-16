// DELETE /api/team/invitations/:id — revoke a pending invitation.  Tags: FR-002
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

export const DELETE = route<{ id: string }>({ limit: 30 }, async ({ params, supabase }) => {
  unwrap(await supabase.rpc('revoke_invitation', { p_invitation_id: requireUuid(params.id) }))
  return { ok: true }
})
