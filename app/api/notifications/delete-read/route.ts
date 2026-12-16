// POST /api/notifications/delete-read  Tags: FR-008
import { route, unwrap } from '@/lib/api/handler'

export const POST = route({}, async ({ supabase }) => ({ deleted: unwrap(await supabase.rpc('delete_read_notifications')) }))
