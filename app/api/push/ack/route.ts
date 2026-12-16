// POST /api/push/ack — a device displayed these notifications (from the service
// worker or the in-app pop-up). Stops the email fallback for them.  Tags: FR-008
import { route, unwrap } from '@/lib/api/handler'
import { shownSchema } from '@/lib/validation/schemas'

export const POST = route({ body: shownSchema, limit: 240 }, async ({ body, supabase }) => ({
  marked: unwrap(await supabase.rpc('mark_notifications_shown', { p_ids: body.ids })),
}))
