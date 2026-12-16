// POST /api/content/posts/:id/carousel — Gemini drafts (or redrafts) the
// post's carousel slides in the person's voice and saves them, keeping the
// carousel's look (theme, accent, cover) if it already has one. Edits and the
// PDF happen in the browser. Read with the caller's own access (RLS: admins).
// Tags: CONTENT SEC-AUTHZ SEC-SECRETS
import { route, unwrap } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { requireUuid } from '@/lib/api/params'
import { voiceComplete, type PostInput, type VoiceInput } from '@/lib/content/ai'
import { DEFAULT_ACCENT, type Carousel } from '@/lib/content/carousel'
import { draftCarousel } from '@/lib/content/write'
import { loadAiCompany } from '@/lib/company/load'

export const maxDuration = 300 // Gemini retries + fallbacks; waiting is not billed as CPU

export const POST = route<{ id: string }>({ limit: 20 }, async ({ params, supabase }) => {
  const id = requireUuid(params.id)
  const { data: post } = await supabase.from('content_posts').select('person_id, topic, angle, notes, draft').eq('id', id)
    .maybeSingle<PostInput & { person_id: string }>()
  if (!post) throw new ApiError(404, 'not_found', 'Post not found.')
  const { data: person } = await supabase.from('content_people')
    .select('organization_id, name, role, kind, voice, pillars, audience, avoid, sample_posts, notes').eq('id', post.person_id).maybeSingle<VoiceInput & { organization_id: string }>()
  if (!person) throw new ApiError(404, 'not_found', 'Person not found.')
  if (!voiceComplete(person)) throw new ApiError(422, 'validation', 'Fill in their voice profile first, so the slides sound like them.')
  const { data: existing } = await supabase.from('content_carousels').select('theme, accent, cover_media_id').eq('post_id', id)
    .maybeSingle<Pick<Carousel, 'theme' | 'accent' | 'cover_media_id'>>()
  const company = await loadAiCompany(supabase, person.organization_id, 'content')
  const r = await draftCarousel(person, post, company)
  if (!r.ok) { await company.ai.refund(); throw new ApiError(r.status, r.status === 429 ? 'rate_limited' : r.status === 422 ? 'validation' : 'server_error', r.message) }
  return unwrap(await supabase.rpc('save_content_carousel', {
    p_post_id: id, p_slides: r.slides, p_theme: existing?.theme ?? 'light', p_accent: existing?.accent ?? DEFAULT_ACCENT,
    p_cover_media_id: existing?.cover_media_id ?? null,
  }))
})
