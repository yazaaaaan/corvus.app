// DELETE /api/content/people/:id — admins remove a person (and their posts).  Tags: CONTENT SEC-AUTHZ
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

export const DELETE = route<{ id: string }>({ limit: 60 }, async ({ params, supabase }) => {
  unwrap(await supabase.rpc('delete_content_person', { p_id: requireUuid(params.id) }))
  return { ok: true }
})
