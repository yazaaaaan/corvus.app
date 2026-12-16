// POST /api/content/people/:id/ideas — Claude suggests post ideas for this
// person (from their voice profile, avoiding topics they already have) and
// adds them at Idea, spread across the next 7 days. The person is read with
// the caller's own access (RLS: admins only).  Tags: CONTENT SEC-AUTHZ SEC-SECRETS
import { route, unwrap } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { apiContext } from '@/lib/api/context'
import { requireUuid } from '@/lib/api/params'
import { ideaDueDates, voiceComplete, type VoiceInput } from '@/lib/content/ai'
import { suggestIdeas } from '@/lib/content/write'
import { storiesFor } from '@/lib/content/stories'
import { dateInZone } from '@/lib/dates'
import { contentIdeasSchema } from '@/lib/validation/schemas'
import { loadAiCompany } from '@/lib/company/load'

export const maxDuration = 300 // Claude retries; waiting is not billed as CPU

export const POST = route<{ id: string }, typeof contentIdeasSchema>({ body: contentIdeasSchema, limit: 20 }, async ({ params, body, supabase }) => {
  const ctx = await apiContext(['admin'])
  const id = requireUuid(params.id)
  const { data: person } = await supabase.from('content_people')
    .select('organization_id, name, role, kind, voice, pillars, audience, avoid, sample_posts, notes').eq('id', id).maybeSingle<VoiceInput & { organization_id: string }>()
  if (!person) throw new ApiError(404, 'not_found', 'Person not found.')
  if (!voiceComplete(person)) throw new ApiError(422, 'validation', 'Fill in their voice profile first (how they sound and what they post about, or a few example posts).')
  const { data: recent } = await supabase.from('content_posts').select('topic').eq('person_id', id)
    .order('created_at', { ascending: false }).limit(60).returns<{ topic: string }[]>()
  const [company, stories] = await Promise.all([loadAiCompany(supabase, person.organization_id, 'content'), storiesFor(supabase, person.organization_id, person)])
  const r = await suggestIdeas(person, (recent ?? []).map((x) => x.topic), body.count, company, stories)
  if (!r.ok) { await company.ai.refund(); throw new ApiError(r.status, r.status === 429 ? 'rate_limited' : r.status === 422 ? 'validation' : 'server_error', r.message) }
  const dates = ideaDueDates(dateInZone(ctx.organization.timezone), r.ideas.length)
  return unwrap(await supabase.rpc('add_content_ideas', {
    p_person_id: id, p_ideas: r.ideas.map((i, k) => ({ ...i, due_date: dates[k] })),
  }))
})
