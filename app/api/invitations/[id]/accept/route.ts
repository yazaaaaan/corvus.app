// POST /api/invitations/:id/accept — verified email must match.  Tags: FR-002
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

export const POST = route<{ id: string }>({ limit: 10 }, async ({ params, supabase }) =>
  unwrap(await supabase.rpc('accept_invitation', { p_invitation_id: requireUuid(params.id) })),
)
