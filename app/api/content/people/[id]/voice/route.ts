// POST /api/content/people/:id/voice — save a person's voice profile (how they
// sound, pillars, audience, what to avoid, example posts).  Tags: CONTENT SEC-AUTHZ SEC-INPUT
import { route, unwrap } from '@/lib/api/handler'
import { requireUuid } from '@/lib/api/params'
import { contentVoiceSchema } from '@/lib/validation/schemas'

export const POST = route<{ id: string }, typeof contentVoiceSchema>({ body: contentVoiceSchema, limit: 60 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('save_content_voice', {
    p_id: requireUuid(params.id), p_voice: body.voice, p_pillars: body.pillars, p_audience: body.audience,
    p_avoid: body.avoid, p_sample_posts: body.sample_posts,
  })))
