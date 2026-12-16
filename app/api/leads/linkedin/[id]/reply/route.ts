// POST /api/leads/linkedin/:id/reply — the person pastes the prospect's newest
// LinkedIn reply; Gemini 3.8 Flash reads the whole conversation, judges it and
// drafts our next message; all three are saved together. The prospect is read
// with the caller's own access (RLS): admins and reviewers of its organization.
// Tags: LEADS SEC-AUTHZ SEC-INPUT
import { route, unwrap } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { requireUuid } from '@/lib/api/params'
import { judgeThread } from '@/lib/linkedin/reply'
import type { LinkedinLead, ThreadMessage } from '@/lib/linkedin/message'
import { linkedinReplySchema } from '@/lib/validation/schemas'
import { loadCompany } from '@/lib/company/load'
import { takeAi } from '@/lib/ai/usage'
import { scoutMissing } from '@/lib/company/profile'

export const maxDuration = 300 // Gemini retries + fallbacks; waiting is not billed as CPU

export const POST = route<{ id: string }, typeof linkedinReplySchema>({ body: linkedinReplySchema, limit: 60 }, async ({ params, body, supabase }) => {
  const id = requireUuid(params.id)
  const { data: lead } = await supabase.from('linkedin_leads').select('id, organization_id, name, headline, company, about, recent_posts, buying_signal, status, attempt')
    .eq('id', id).maybeSingle<Pick<LinkedinLead, 'id' | 'organization_id' | 'name' | 'headline' | 'company' | 'about' | 'recent_posts' | 'buying_signal' | 'status' | 'attempt'>>()
  if (!lead) throw new ApiError(404, 'not_found', 'Prospect not found.')
  if (!['messaged', 'replied', 'interested', 'no_reply'].includes(lead.status)) throw new ApiError(409, 'conflict', 'Send them a DM first.')
  const profile = await loadCompany(supabase, lead.organization_id)
  const missing = scoutMissing(profile)
  if (missing) throw new ApiError(409, 'conflict', missing)
  const { data: thread } = await supabase.from('linkedin_messages').select('direction, body').eq('lead_id', id).eq('attempt', lead.attempt)
    .order('created_at').limit(200).returns<Pick<ThreadMessage, 'direction' | 'body'>[]>()

  const company = { ...profile, ai: await takeAi(supabase, lead.organization_id, 'scout') }
  const result = await judgeThread(lead, [...(thread ?? []), { direction: 'in', body: body.reply }], company)
  if (!result.ok) await company.ai.refund()
  if (!result.ok) throw new ApiError(result.status, result.status === 429 ? 'rate_limited' : result.status === 422 ? 'validation' : 'server_error', result.message)
  return unwrap(await supabase.rpc('add_linkedin_reply', {
    p_id: id, p_body: body.reply, p_verdict: result.verdict, p_reason: result.reason, p_draft: result.reply,
  }))
})
