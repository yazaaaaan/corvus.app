// Content, AI calls: Gemini writes a post in the person's voice (fixing it at
// most twice if it breaks a rule) and suggests ideas. Server only; the key
// stays in Vercel. Waiting on Gemini is not billed as Vercel CPU.
// Tags: CONTENT SEC-SECRETS SEC-ERRORS
import 'server-only'
import { z } from 'zod'
import { ask, type Turn } from '@/lib/linkedin/ai'
import { withCompany, type Company } from '@/lib/company/profile'
import {
  buildIdeasPrompt, buildVoicePrompt, buildWritePrompt, cleanPost, CONTENT_MODELS, IDEAS_PROMPT, postProblem, VOICE_PROMPT, WRITE_PROMPT,
  type PostInput, type VoiceInput, type VoiceMode,
} from '@/lib/content/ai'
import { buildCarouselPrompt, CAROUSEL_PROMPT, cleanSlides, type Slide } from '@/lib/content/carousel'

const MAX_FIXES = 2
type Fail = { ok: false; status: number; message: string }

const Slides = z.object({ slides: z.array(z.object({ title: z.string(), body: z.string() })) })
const { $schema: _ignoredSlides, ...SLIDES_SCHEMA } = z.toJSONSchema(Slides) as Record<string, unknown>

/** Gemini turns a post into carousel slides in the person's voice. */
export async function draftCarousel(person: VoiceInput, post: PostInput, company: Company): Promise<{ ok: true; slides: Slide[] } | Fail> {
  const res = await ask(CONTENT_MODELS.writer.id, withCompany(CAROUSEL_PROMPT, company), [{ role: 'user', text: withCompany(buildCarouselPrompt(person, post), company) }],
    { route: company.ai?.route, json: SLIDES_SCHEMA, maxTokens: 6000, timeoutMs: 90_000, priority: 'low' })
  if (!res.ok) return res
  let parsed: unknown
  try { parsed = JSON.parse(res.text.replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { parsed = null }
  const out = Slides.safeParse(parsed)
  if (!out.success) return { ok: false, status: 422, message: 'Gemini’s slides didn’t come back in the right shape. Try again.' }
  const slides = cleanSlides(out.data.slides)
  if (slides.length < 3) return { ok: false, status: 422, message: 'Gemini made too few slides. Try again, or write the post first.' }
  return { ok: true, slides }
}

const Voice = z.object({ voice: z.string(), pillars: z.string(), audience: z.string(), avoid: z.string(), sample_posts: z.string() })
const { $schema: _ignoredVoice, ...VOICE_SCHEMA } = z.toJSONSchema(Voice) as Record<string, unknown>
export type VoiceDraft = z.infer<typeof Voice>

/** Gemini drafts a voice profile from pasted LinkedIn posts or interview answers. Nothing is saved here. */
export async function draftVoice(person: Pick<VoiceInput, 'name' | 'role' | 'kind'>, mode: VoiceMode, text: string, company: Company): Promise<{ ok: true; voice: VoiceDraft } | Fail> {
  const res = await ask(CONTENT_MODELS.writer.id, withCompany(VOICE_PROMPT, company), [{ role: 'user', text: withCompany(buildVoicePrompt(person, mode, text), company) }],
    { route: company.ai?.route, json: VOICE_SCHEMA, maxTokens: 8000, timeoutMs: 90_000, priority: 'low' })
  if (!res.ok) return res
  let parsed: unknown
  try { parsed = JSON.parse(res.text.replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { parsed = null }
  const out = Voice.safeParse(parsed)
  if (!out.success) return { ok: false, status: 422, message: 'Gemini’s profile didn’t come back in the right shape. Try again.' }
  const clip = (s: string, max: number) => s.replace(/\s*—\s*/g, ', ').trim().slice(0, max)
  const v = out.data
  const voice = { voice: clip(v.voice, 4000), pillars: clip(v.pillars, 2000), audience: clip(v.audience, 1000), avoid: clip(v.avoid, 1000), sample_posts: v.sample_posts.trim().slice(0, 15000) }
  if (!voice.voice && !voice.pillars) return { ok: false, status: 422, message: 'There wasn’t enough to go on. Paste more posts or longer answers.' }
  return { ok: true, voice }
}

export async function writePost(person: VoiceInput, post: PostInput, company: Company, instructions = ''): Promise<{ ok: true; text: string } | Fail> {
  const turns: Turn[] = [{ role: 'user', text: withCompany(buildWritePrompt(person, post, instructions), company) }]
  const system = withCompany(WRITE_PROMPT, company)
  for (let attempt = 0; attempt <= MAX_FIXES; attempt++) {
    const res = await ask(CONTENT_MODELS.writer.id, system, turns, { route: company.ai?.route, maxTokens: 6000, timeoutMs: 60_000, priority: 'low' })
    if (!res.ok) return res
    const text = cleanPost(res.text)
    const problem = postProblem(text)
    if (!problem) return { ok: true, text }
    turns.push({ role: 'assistant', text: res.text }, { role: 'user', text: `${problem} Output only the post text.` })
  }
  return { ok: false, status: 422, message: 'Gemini couldn’t get the post right. Try again or write it yourself.' }
}

const Ideas = z.object({ ideas: z.array(z.object({ topic: z.string(), angle: z.string() })) })
const { $schema: _ignored, ...IDEAS_SCHEMA } = z.toJSONSchema(Ideas) as Record<string, unknown>

export async function suggestIdeas(person: VoiceInput, recentTopics: string[], count: number, company: Company): Promise<{ ok: true; ideas: { topic: string; angle: string }[] } | Fail> {
  const res = await ask(CONTENT_MODELS.ideas.id, withCompany(IDEAS_PROMPT, company), [{ role: 'user', text: withCompany(buildIdeasPrompt(person, recentTopics, count), company) }],
    { route: company.ai?.route, json: IDEAS_SCHEMA, maxTokens: 4000, timeoutMs: 60_000, priority: 'low' })
  if (!res.ok) return res
  let parsed: unknown
  try { parsed = JSON.parse(res.text.replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { parsed = null }
  const out = Ideas.safeParse(parsed)
  if (!out.success) return { ok: false, status: 422, message: 'Gemini’s ideas didn’t come back in the right shape. Try again.' }
  const tidy = (s: string, max: number) => s.replace(/\s*—\s*/g, ', ').replace(/\s+/g, ' ').trim().slice(0, max)
  const ideas = out.data.ideas.map((i) => ({ topic: tidy(i.topic, 300), angle: tidy(i.angle, 600) })).filter((i) => i.topic).slice(0, count)
  if (ideas.length === 0) return { ok: false, status: 422, message: 'Gemini didn’t suggest any ideas. Try again.' }
  return { ok: true, ideas }
}
