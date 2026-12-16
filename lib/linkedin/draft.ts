// Ask Gemini 3.6 Flash for the first DM to someone who just accepted. Server
// only. If the DM breaks a rule (too long, banned opener, a link), it is asked
// to fix it, at most twice; after that the person writes it.
// Tags: LEADS SEC-SECRETS SEC-ERRORS
import 'server-only'
import { ask, type Turn } from '@/lib/linkedin/ai'
import { withCompany, type Company } from '@/lib/company/profile'
import { buildFollowupPrompt, buildUserPrompt, cleanDm, dmProblem, polishChat, polishDm, stripOpener, FIRST_DM_PROMPT, FOLLOWUP_PROMPT, SCOUT_MODELS, type DraftInput, type ThreadMessage } from '@/lib/linkedin/message'

const MAX_FIXES = 2

export type DraftResult = { ok: true; message: string } | { ok: false; status: number; message: string }

export async function draftFirstDm(lead: DraftInput, company: Company): Promise<DraftResult> {
  const system = withCompany(FIRST_DM_PROMPT, company)
  const turns: Turn[] = [{ role: 'user', text: buildUserPrompt(lead) }]
  for (let attempt = 0; attempt <= MAX_FIXES; attempt++) {
    const res = await ask(SCOUT_MODELS.notes.id, system, turns, { route: company.ai?.route, maxTokens: 4000, timeoutMs: 40_000, thinking: 'low', topModelsOnly: true, hedgeMs: 7_000 })
    if (!res.ok) return res
    const dm = stripOpener(cleanDm(res.text), lead.name)
    const problem = dmProblem(dm)
    if (!problem) return { ok: true, message: polishDm(dm, lead.name) }
    turns.push({ role: 'assistant', text: res.text }, { role: 'user', text: `${problem} Output only the message text.` })
  }
  return { ok: false, status: 422, message: 'Scout couldn’t get the DM right. Write it yourself or try again.' }
}

/** Follow-up n (1–3) for someone who hasn't replied to our first DM. */
export async function draftFollowup(lead: DraftInput, thread: Pick<ThreadMessage, 'direction' | 'body'>[], n: number, company: Company): Promise<DraftResult> {
  const system = withCompany(FOLLOWUP_PROMPT, company)
  const turns: Turn[] = [{ role: 'user', text: buildFollowupPrompt(lead, thread, n) }]
  for (let attempt = 0; attempt <= MAX_FIXES; attempt++) {
    const res = await ask(SCOUT_MODELS.notes.id, system, turns, { route: company.ai?.route, maxTokens: 3000, timeoutMs: 40_000, thinking: 'low', topModelsOnly: true, hedgeMs: 7_000 })
    if (!res.ok) return res
    const dm = stripOpener(cleanDm(res.text), lead.name)
    const problem = dmProblem(dm) ?? (dm.length > 500 ? `That is ${dm.length} characters. Shorten it to under 400.` : null)
    if (!problem) return { ok: true, message: polishChat(dm, lead.name) }
    turns.push({ role: 'assistant', text: res.text }, { role: 'user', text: `${problem} Output only the message text.` })
  }
  return { ok: false, status: 422, message: 'Scout couldn’t get the follow-up right. Write it yourself or try again.' }
}
