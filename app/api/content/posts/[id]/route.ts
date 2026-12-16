// DELETE /api/content/posts/:id — admins remove a post.  Tags: CONTENT SEC-AUTHZ
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'

export const DELETE = route<{ id: string }>({ limit: 120 }, async ({ params, supabase }) => {
  unwrap(await supabase.rpc('delete_content_post', { p_id: requireUuid(params.id) }))
  return { ok: true }
})
