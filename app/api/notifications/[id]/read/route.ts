// POST /api/notifications/:id/read — recipient only.  Tags: FR-008 AC-07
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

export const POST = route<{ id: string }>({}, async ({ params, supabase }) => {
  unwrap(await supabase.rpc('mark_notification_read', { p_notification_id: requireUuid(params.id) }))
  return { ok: true }
})
