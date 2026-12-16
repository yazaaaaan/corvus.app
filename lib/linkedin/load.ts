// Scout reads (RLS: admins and reviewers of the organization).  Tags: LEADS
import 'server-only'
import { createClient } from '@/lib/supabase/server'
import { followupDue, type LinkedinLead, type Niche, type ThreadMessage } from '@/lib/linkedin/message'

const COLS = 'id, organization_id, name, profile_url, company, headline, about, recent_posts, buying_signal, outreach_id, notes, public_url, niche_id, draft, draft_source, status, requested_at, accepted_at, last_message_at, first_reply_at, reply_verdict, reply_reason, created_at, attempt, first_dm_at, followups_sent, replied_this_attempt, cooldown_until, tried_ids'

export async function loadLinkedinLeads(orgId: string) {
  const supabase = await createClient()
  const { data } = await supabase.from('linkedin_leads').select(COLS).eq('organization_id', orgId)
    .order('created_at', { ascending: false }).limit(2000).returns<LinkedinLead[]>()
  return data ?? []
}

/** The conversations of these prospects, oldest message first. */
export async function loadThreads(orgId: string, leadIds: string[]) {
  const threads = new Map<string, ThreadMessage[]>()
  if (!leadIds.length) return threads
  const supabase = await createClient()
  const { data } = await supabase.from('linkedin_messages').select('lead_id, direction, body, created_at, attempt, kind').eq('organization_id', orgId)
    .in('lead_id', leadIds.slice(0, 500)).order('created_at').limit(5000).returns<ThreadMessage[]>()
  for (const m of data ?? []) threads.set(m.lead_id, [...(threads.get(m.lead_id) ?? []), m])
  return threads
}

export async function loadNiches(orgId: string) {
  const supabase = await createClient()
  const { data } = await supabase.from('linkedin_niches').select('id, name').eq('organization_id', orgId).order('name').limit(200).returns<Niche[]>()
  return data ?? []
}

/** Messages waiting to be sent (the Scout button's count): first DMs and replies. */
export async function linkedinWaiting(orgId: string) {
  const supabase = await createClient()
  const { data } = await supabase.from('linkedin_leads').select('status, first_dm_at, followups_sent, replied_this_attempt').eq('organization_id', orgId)
    .in('status', ['accepted', 'replied', 'interested', 'messaged']).limit(5000)
    .returns<Pick<LinkedinLead, 'status' | 'first_dm_at' | 'followups_sent' | 'replied_this_attempt'>[]>()
  const rows = data ?? []
  const now = Date.now()
  return {
    firstDms: rows.filter((r) => r.status === 'accepted').length,
    replies: rows.filter((r) => r.status === 'replied' || r.status === 'interested').length + rows.filter((r) => followupDue(r, now)).length,
  }
}
