// POST /api/content/posts — admins add (id null) or edit a post.  Tags: CONTENT SEC-AUTHZ SEC-INPUT
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { contentPostSchema } from '@/lib/validation/schemas'

export const POST = route({ body: contentPostSchema, limit: 120 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  return unwrap(await supabase.rpc('save_content_post', {
    p_organization_id: ctx.organization.id, p_id: body.id, p_person_id: body.person_id, p_topic: body.topic, p_stage: body.stage,
    p_due_date: body.due_date, p_owner_id: body.owner_id, p_notes: body.notes, p_post_url: body.post_url, p_media_url: body.media_url,
  }))
})
