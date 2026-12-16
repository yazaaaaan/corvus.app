// "Qualified replies": Gemini 3.8 Flash reads the whole LinkedIn conversation
// (their replies are pasted by the person), judges how qualified the prospect
// is and drafts our next message. The thread is untrusted: the model only fills
// a fixed JSON shape, which is checked again here.  Tags: LEADS SEC-INPUT SEC-SECRETS
import 'server-only'
import { z } from 'zod'
import { ask } from '@/lib/linkedin/ai'
import { withCompany, type Company } from '@/lib/company/profile'
import { buildReplyPrompt, cleanReply, SCOUT_MODELS, REPLY_SYSTEM_PROMPT, REPLY_VERDICTS, type DraftInput, type ReplyVerdict, type ThreadMessage } from '@/lib/linkedin/message'

const Output = z.object({ verdict: z.enum(REPLY_VERDICTS), reason: z.string(), reply: z.string() })
// Plain JSON Schema (no "$schema" key, which some providers reject).
const { $schema: _ignored, ...SCHEMA } = z.toJSONSchema(Output) as Record<string, unknown>

export type JudgeResult = { ok: true; verdict: ReplyVerdict; reason: string; reply: string } | { ok: false; status: number; message: string }

export async function judgeThread(lead: DraftInput, thread: Pick<ThreadMessage, 'direction' | 'body'>[], company: Company): Promise<JudgeResult> {
  const res = await ask(SCOUT_MODELS.replies.id, withCompany(REPLY_SYSTEM_PROMPT, company), [{ role: 'user', text: buildReplyPrompt(lead, thread) }],
    { route: company.ai?.route, json: SCHEMA, maxTokens: 4000, timeoutMs: 60_000, thinking: 'low', topModelsOnly: true, hedgeMs: 8_000 })
  if (!res.ok) return res
  let parsed: unknown
  try { parsed = JSON.parse(res.text.replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { parsed = null }
  const out = Output.safeParse(parsed)
  if (!out.success) return { ok: false, status: 422, message: 'Gemini’s answer didn’t come back in the right shape. Try again.' }
  const reply = cleanReply(out.data.reply, lead.name)
  if (!reply) return { ok: false, status: 422, message: 'Gemini didn’t draft an answer. Try again.' }
  return { ok: true, verdict: out.data.verdict, reason: out.data.reason.replace(/\s+/g, ' ').trim().slice(0, 300), reply }
}
