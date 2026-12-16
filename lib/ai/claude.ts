// One way to call Claude from the server. Opus writes (posts, voice profiles,
// carousels); Haiku does quick work (ideas). Opus uses the server-side refusal
// fallback so a declined request is retried on a fallback model instead of
// failing. Returns the same { ok, text } shape the content code expects.
// Tags: SEC-SECRETS SEC-ERRORS
import 'server-only'
import Anthropic from '@anthropic-ai/sdk'
import { serverEnv } from '@/lib/server-env'

export const CLAUDE = { writer: 'claude-opus-5-5', quick: 'claude-haiku-5-5' } as const
type Model = (typeof CLAUDE)[keyof typeof CLAUDE]

export type ClaudeTurn = { role: 'user' | 'assistant'; text: string }
export type ClaudeResult = { ok: true; text: string } | { ok: false; status: number; message: string }

let client: Anthropic | null = null

export async function askClaude(model: Model, system: string, turns: ClaudeTurn[],
  { maxTokens = 8000, effort = 'medium', json }: { maxTokens?: number; effort?: 'low' | 'medium' | 'high'; json?: Record<string, unknown> } = {}): Promise<ClaudeResult> {
  const key = serverEnv().ANTHROPIC_API_KEY
  if (!key) return { ok: false, status: 503, message: 'AI writing needs an Anthropic API key (ANTHROPIC_API_KEY). Ask your admin to add it.' }
  client ??= new Anthropic({ apiKey: key, maxRetries: 2 })
  const sys = json ? `${system}\n\nReply with JSON only, no other text, matching this JSON schema:\n${JSON.stringify(json)}` : system
  const messages = turns.map((t) => ({ role: t.role, content: t.text }))
  try {
    const msg = model === CLAUDE.writer
      ? await client.beta.messages.create({
          model, max_tokens: maxTokens, system: sys, messages, output_config: { effort },
          betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        })
      : await client.messages.create({ model, max_tokens: maxTokens, system: sys, messages, output_config: { effort } })
    if (msg.stop_reason === 'refusal') return { ok: false, status: 422, message: 'Claude declined this one. Change the topic or notes and try again.' }
    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim()
    if (!text) return { ok: false, status: 502, message: 'Claude returned nothing. Try again.' }
    if (msg.stop_reason === 'max_tokens') return { ok: false, status: 502, message: 'Claude ran out of room before finishing. Try again.' }
    return { ok: true, text }
  } catch (e) {
    const status = e instanceof Anthropic.APIError ? e.status ?? 502 : 502
    if (status === 429) return { ok: false, status: 429, message: 'Claude is busy right now. Try again in a minute.' }
    if (status === 401 || status === 403) return { ok: false, status: 503, message: 'The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.' }
    console.error('[claude] request failed', status, e instanceof Error ? e.name : 'unknown')
    return { ok: false, status: 502, message: 'Couldn’t reach Claude. Try again.' }
  }
}

/** Pull the first JSON object out of a reply (tolerates code fences or stray text). */
export function parseJsonReply(text: string): unknown {
  const t = text.replace(/^```(?:json)?\s*|\s*```$/g, '')
  try { return JSON.parse(t) } catch { /* fall through */ }
  const m = t.match(/\{[\s\S]*\}/)
  try { return m ? JSON.parse(m[0]) : null } catch { return null }
}
