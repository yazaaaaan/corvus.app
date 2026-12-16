// DELETE /api/audits/:id — remove a saved audit.  Tags: AUDIT SEC-AUTHZ
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { requireUuid } from '@/lib/api/params'

export const DELETE = route<{ id: string }>({ limit: 30 }, async ({ params, supabase }) => {
  await apiContext(['admin', 'reviewer'])
  unwrap(await supabase.rpc('delete_linkedin_audit', { p_id: requireUuid(params.id) }))
  return { ok: true }
})
