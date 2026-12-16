// DELETE /api/leads/linkedin/:id — admins remove a prospect added by mistake.
// Tags: LEADS SEC-AUTHZ
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

export const DELETE = route<{ id: string }>({ limit: 60 }, async ({ params, supabase }) => {
  unwrap(await supabase.rpc('delete_linkedin_lead', { p_id: requireUuid(params.id) }))
  return { ok: true }
})
