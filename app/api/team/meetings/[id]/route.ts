// DELETE /api/team/meetings/:id — admin cancels a meeting (invitees are told).
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

export const DELETE = route<{ id: string }>({ limit: 30 }, async ({ params, supabase }) =>
  unwrap(await supabase.rpc('cancel_meeting', { p_meeting_id: requireUuid(params.id) })),
)
