// POST /api/brain/interview: save the last answer (if any) and get the next
// question from Claude, based on everything this person has told the Brain.
// Tags: BRAIN SEC-AUTHZ SEC-INPUT
import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import { route } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { ApiError } from '@/lib/api/errors'
import { serverEnv } from '@/lib/server-env'
import { BRAIN_MODEL, INTERVIEWER_SYSTEM, TOPICS, interviewerPrompt, parseNextQuestion, type Entry } from '@/lib/brain/interview'

const body = z.object({
  last: z.object({ topic: z.enum(TOPICS), question: z.string().min(1).max(1000), answer: z.string().trim().min(1).max(8000) }).nullable(),
})

export const POST = route({ body, limit: 30 }, async ({ body, supabase, user }) => {
  const ctx = await apiContext()
  if (body.last) {
    const { error } = await supabase.from('brain_entries').insert({ organization_id: ctx.organization.id, user_id: user.id, ...body.last })
    if (error) throw new ApiError(400, 'bad_request', 'Could not save that answer.')
  }
  const { data } = await supabase.from('brain_entries').select('topic, question, answer')
    .eq('organization_id', ctx.organization.id).eq('user_id', user.id).order('created_at', { ascending: false }).limit(80)
  const entries = (data ?? []) as Entry[]

  const key = serverEnv().ANTHROPIC_API_KEY
  if (!key) return { next: parseNextQuestion(''), saved: entries.length, ai: false }

  const client = new Anthropic({ apiKey: key })
  // Server-side fallback: if Opus declines, the API retries on a fallback
  // model by refusal category instead of failing the interview.
  const msg = await client.beta.messages.create({
    model: BRAIN_MODEL,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    max_tokens: 1024,
    output_config: { effort: 'low' },
    system: INTERVIEWER_SYSTEM,
    messages: [{ role: 'user', content: interviewerPrompt(ctx.profile.full_name ?? ctx.email ?? 'this person', entries) }],
  })
  if (msg.stop_reason === 'refusal') return { next: parseNextQuestion(''), saved: entries.length, ai: false }
  const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
  return { next: parseNextQuestion(text), saved: entries.length, ai: true }
})
