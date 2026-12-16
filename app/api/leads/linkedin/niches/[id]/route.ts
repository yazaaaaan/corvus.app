// PATCH  /api/leads/linkedin/niches/:id — admins rename a niche.
// DELETE /api/leads/linkedin/niches/:id — admins delete it (its prospects stay,
// with no niche).  Tags: LEADS SEC-AUTHZ SEC-INPUT
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { linkedinNicheSchema } from '@/lib/validation/schemas'

export const PATCH = route<{ id: string }, typeof linkedinNicheSchema>({ body: linkedinNicheSchema, limit: 30 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('rename_linkedin_niche', { p_id: requireUuid(params.id), p_name: body.name })))

export const DELETE = route<{ id: string }>({ limit: 30 }, async ({ params, supabase }) => {
  unwrap(await supabase.rpc('delete_linkedin_niche', { p_id: requireUuid(params.id) }))
  return { ok: true }
})
