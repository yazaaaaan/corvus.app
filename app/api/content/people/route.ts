// POST /api/content/people — admins add (id null) or edit a person we make
// content for (in-house or client).  Tags: CONTENT SEC-AUTHZ SEC-INPUT
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { contentPersonSchema } from '@/lib/validation/schemas'

export const POST = route({ body: contentPersonSchema, limit: 60 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  return unwrap(await supabase.rpc('save_content_person', {
    p_organization_id: ctx.organization.id, p_id: body.id, p_kind: body.kind, p_name: body.name, p_linkedin_url: body.linkedin_url,
    p_role: body.role, p_posts_per_week: body.posts_per_week, p_status: body.status, p_start_date: body.start_date,
    p_writer_id: body.writer_id, p_designer_id: body.designer_id, p_notes: body.notes,
  }))
})
