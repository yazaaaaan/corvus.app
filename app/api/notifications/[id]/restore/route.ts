// POST /api/notifications/:id/restore — undo a delete (recipient only).  Tags: FR-008
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

export const POST = route<{ id: string }>({}, async ({ params, supabase }) => {
  unwrap(await supabase.rpc('restore_notification', { p_notification_id: requireUuid(params.id) }))
  return { ok: true }
})
