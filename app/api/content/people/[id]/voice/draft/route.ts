// POST /api/content/people/:id/voice/draft — Gemini drafts a voice profile
// from pasted LinkedIn posts or interview answers and returns it for the
// admin to check; nothing is saved until they press Save. The person is read
// with the caller's own access (RLS: admins only).  Tags: CONTENT SEC-AUTHZ SEC-SECRETS SEC-INPUT
import { route } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { requireUuid } from '@/lib/api/params'
import { draftVoice } from '@/lib/content/write'
import { contentVoiceDraftSchema } from '@/lib/validation/schemas'
import { loadAiCompany } from '@/lib/company/load'

export const maxDuration = 300 // Gemini retries + fallbacks; waiting is not billed as CPU

export const POST = route<{ id: string }, typeof contentVoiceDraftSchema>({ body: contentVoiceDraftSchema, limit: 20, maxBytes: 160 * 1024 }, async ({ params, body, supabase }) => {
  const { data: person } = await supabase.from('content_people').select('organization_id, name, role, kind').eq('id', requireUuid(params.id))
    .maybeSingle<{ organization_id: string; name: string; role: string; kind: 'inhouse' | 'client' }>()
  if (!person) throw new ApiError(404, 'not_found', 'Person not found.')
  const company = await loadAiCompany(supabase, person.organization_id, 'content')
  const r = await draftVoice(person, body.mode, body.text, company)
  if (!r.ok) { await company.ai.refund(); throw new ApiError(r.status, r.status === 429 ? 'rate_limited' : r.status === 422 ? 'validation' : 'server_error', r.message) }
  return r.voice
})
