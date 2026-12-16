// POST /api/leads/linkedin/:id/draft — Scout writes the next DM: the first
// one (Gemini 3.6 Flash) for someone who just accepted, or, mid-conversation, a
// fresh draft of our reply (Gemini 3.8 Flash, reading the whole thread).
// PATCH saves a person's own edit of the draft. The prospect is read with the
// caller's own access (RLS): admins and reviewers of its organization.
// Tags: LEADS SEC-AUTHZ SEC-SECRETS
import { route, unwrap } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { requireUuid } from '@/lib/api/params'
import { draftFirstDm, draftFollowup } from '@/lib/linkedin/draft'
import { judgeThread } from '@/lib/linkedin/reply'
import { followupDue, type LinkedinLead, type ThreadMessage } from '@/lib/linkedin/message'
import { linkedinDraftSchema } from '@/lib/validation/schemas'
import { loadCompany } from '@/lib/company/load'
import { takeAi } from '@/lib/ai/usage'
import { scoutMissing } from '@/lib/company/profile'

export const maxDuration = 300 // Gemini retries + fallbacks; waiting is not billed as CPU

const fail = (r: { status: number; message: string }) =>
  new ApiError(r.status, r.status === 429 ? 'rate_limited' : r.status === 422 ? 'validation' : 'server_error', r.message)

export const POST = route<{ id: string }>({ limit: 60 }, async ({ params, supabase }) => {
  const id = requireUuid(params.id)
  const { data: lead } = await supabase.from('linkedin_leads').select('id, organization_id, name, headline, company, about, recent_posts, buying_signal, status, first_dm_at, followups_sent, replied_this_attempt, attempt')
    .eq('id', id).maybeSingle<Pick<LinkedinLead, 'id' | 'organization_id' | 'name' | 'headline' | 'company' | 'about' | 'recent_posts' | 'buying_signal' | 'status' | 'first_dm_at' | 'followups_sent' | 'replied_this_attempt' | 'attempt'>>()
  if (!lead) throw new ApiError(404, 'not_found', 'Prospect not found.')
  const isFollowup = followupDue(lead, Date.now())
  if (!['accepted', 'replied', 'interested'].includes(lead.status) && !isFollowup) throw new ApiError(409, 'conflict', 'No DM is due for this person.')
  const profile = await loadCompany(supabase, lead.organization_id)
  const missing = scoutMissing(profile)
  if (missing) throw new ApiError(409, 'conflict', missing)
  const company = { ...profile, ai: await takeAi(supabase, lead.organization_id, 'scout') }
  const failed = async (r: { status: number; message: string }) => { await company.ai.refund(); return fail(r) }

  let text: string
  if (lead.status === 'accepted') {
    const r = await draftFirstDm(lead, company)
    if (!r.ok) throw await failed(r)
    text = r.message
  } else {
    const { data: thread } = await supabase.from('linkedin_messages').select('direction, body').eq('lead_id', id).eq('attempt', lead.attempt)
      .order('created_at').limit(200).returns<Pick<ThreadMessage, 'direction' | 'body'>[]>()
    if (isFollowup) {
      const f = await draftFollowup(lead, thread ?? [], lead.followups_sent + 1, company)
      if (!f.ok) throw await failed(f)
      return unwrap(await supabase.rpc('save_linkedin_draft', { p_id: id, p_draft: f.message, p_source: 'claude' }))
    }
    const r = await judgeThread(lead, thread ?? [], company)
    if (!r.ok) throw await failed(r)
    text = r.reply
  }
  return unwrap(await supabase.rpc('save_linkedin_draft', { p_id: id, p_draft: text, p_source: 'claude' }))
})

export const PATCH = route<{ id: string }, typeof linkedinDraftSchema>({ body: linkedinDraftSchema, limit: 120 }, async ({ params, body, supabase }) =>
  unwrap(await supabase.rpc('save_linkedin_draft', { p_id: requireUuid(params.id), p_draft: body.draft, p_source: 'manual' })))
