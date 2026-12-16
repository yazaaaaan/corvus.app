// POST  /api/content/posts/:id/write — Claude writes three versions of the post
//       in the person's voice from their Brain stories (the first is saved),
//       or reworks the draft with an instruction.
// PATCH /api/content/posts/:id/write — save an admin's own edit of the text.
// Post and person are read with the caller's own access (RLS: admins only).
// Tags: CONTENT SEC-AUTHZ SEC-SECRETS
import { route, unwrap } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { requireUuid } from '@/lib/api/params'
import { voiceComplete, type PostInput, type VoiceInput } from '@/lib/content/ai'
import { writePost } from '@/lib/content/write'
import { contentDraftSchema, contentWriteSchema } from '@/lib/validation/schemas'
import { loadAiCompany } from '@/lib/company/load'
import { storiesFor } from '@/lib/content/stories'

export const maxDuration = 300 // Claude retries + fallbacks; waiting is not billed as CPU

export const POST = route<{ id: string }, typeof contentWriteSchema>({ body: contentWriteSchema, limit: 30 }, async ({ params, body, supabase }) => {
  const id = requireUuid(params.id)
  const { data: post } = await supabase.from('content_posts').select('person_id, topic, angle, notes, draft').eq('id', id)
    .maybeSingle<PostInput & { person_id: string }>()
  if (!post) throw new ApiError(404, 'not_found', 'Post not found.')
  const { data: person } = await supabase.from('content_people')
    .select('organization_id, name, role, kind, voice, pillars, audience, avoid, sample_posts, notes').eq('id', post.person_id).maybeSingle<VoiceInput & { organization_id: string }>()
  if (!person) throw new ApiError(404, 'not_found', 'Person not found.')
  if (!voiceComplete(person)) throw new ApiError(422, 'validation', 'Fill in their voice profile first (how they sound and what they post about, or a few example posts).')
  const [company, stories] = await Promise.all([loadAiCompany(supabase, person.organization_id, 'content'), storiesFor(supabase, person.organization_id, person)])
  const r = await writePost(person, post, company, body.instructions, stories)
  if (!r.ok) { await company.ai.refund(); throw new ApiError(r.status, r.status === 429 ? 'rate_limited' : r.status === 422 ? 'validation' : 'server_error', r.message) }
  const saved = unwrap(await supabase.rpc('save_content_draft', { p_id: id, p_draft: r.text, p_source: 'ai' })) as Record<string, unknown>
  return { ...saved, options: r.options, stories: stories.length }
})

export const PATCH = route<{ id: string }, typeof contentDraftSchema>({ body: contentDraftSchema, limit: 120 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('save_content_draft', { p_id: requireUuid(params.id), p_draft: body.draft, p_source: 'manual' })))
