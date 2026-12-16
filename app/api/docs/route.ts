// POST /api/docs — admin adds a link, or registers a file already uploaded to
// the private team-docs bucket (Storage RLS restricted the upload).
// Tags: SEC-FILES SEC-AUTHZ (checked in add_doc_link / register_doc_file)
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { addDocSchema } from '@/lib/validation/schemas'

export const POST = route({ body: addDocSchema, limit: 30 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  const org = ctx.organization.id
  return body.kind === 'link'
    ? unwrap(await supabase.rpc('add_doc_link', { p_organization_id: org, p_title: body.title, p_url: body.url, p_description: body.description }))
    : unwrap(await supabase.rpc('register_doc_file', {
      p_organization_id: org, p_title: body.title, p_storage_path: body.storage_path, p_filename: body.filename,
      p_content_type: body.content_type, p_size_bytes: body.size_bytes, p_description: body.description,
    }))
})
