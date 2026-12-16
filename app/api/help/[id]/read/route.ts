// POST /api/help/:id/read — the caller has seen this thread (read receipts).
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

export const POST = route<{ id: string }>({ limit: 120 }, async ({ params, supabase }) => {
  unwrap(await supabase.rpc('mark_help_read', { p_request_id: requireUuid(params.id) }))
  return { ok: true }
})
