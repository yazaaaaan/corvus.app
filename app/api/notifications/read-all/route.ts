// POST /api/notifications/read-all  Tags: FR-008
import { route, unwrap } from '@/lib/api/handler'

export const POST = route({}, async ({ supabase }) => ({ updated: unwrap(await supabase.rpc('mark_all_notifications_read')) }))
