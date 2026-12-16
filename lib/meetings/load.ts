// Meetings reads (RLS: admins and reviewers only).  Tags: MEETINGS
import 'server-only'
import { createClient } from '@/lib/supabase/server'
import { bookedByYung } from '@/lib/meetings/calendly'

export type Meeting = {
  id: string; calendly_event_uri: string; event_name: string; start_at: string; end_at: string | null; join_url: string
  invitee_name: string; invitee_email: string; answers: { question: string; answer: string }[]; utm_source: string
  status: 'booked' | 'cancelled'; rescheduled: boolean; cancel_reason: string; outcome: 'held' | 'no_show' | null; booked_at: string | null
}
export type CalendlyState = { organization_id: string; account_name: string; last_synced_at: string | null; last_error: string | null; linked_at: string; uses_server_token: boolean; token_hint: string }

const COLS = 'id, calendly_event_uri, event_name, start_at, end_at, join_url, invitee_name, invitee_email, answers, utm_source, status, rescheduled, cancel_reason, outcome, booked_at'

export async function loadMeetingsBetween(orgId: string, fromIso: string, toIso: string, { ascending = true, limit = 500 } = {}) {
  const supabase = await createClient()
  const { data } = await supabase.from('meetings').select(COLS).eq('organization_id', orgId)
    .gte('start_at', fromIso).lt('start_at', toIso).order('start_at', { ascending }).limit(limit).returns<Meeting[]>()
  return data ?? []
}

export async function loadCalendlyState(orgId: string) {
  const supabase = await createClient()
  const { data } = await supabase.from('calendly_sync_state').select('organization_id, account_name, last_synced_at, last_error, linked_at, uses_server_token, token_hint')
    .eq('organization_id', orgId).maybeSingle<CalendlyState>()
  return data
}

/** Yung's prospects by lower-case email (for the "Booked by Yung" tag and links). */
export async function yungPeople(orgId: string) {
  const supabase = await createClient()
  const { data } = await supabase.from('lead_prospects').select('id, yung_id, email, first_name, last_name, title, company_yung_id')
    .eq('organization_id', orgId).neq('email', '').limit(20000)
    .returns<{ id: string; yung_id: string; email: string; first_name: string; last_name: string; title: string; company_yung_id: string }[]>()
  return new Map((data ?? []).map((p) => [p.email.toLowerCase(), p]))
}

/** Live (not cancelled) meetings per Yung prospect, soonest upcoming first, else latest. */
export async function meetingsByProspect(orgId: string) {
  const [people, rows] = await Promise.all([
    yungPeople(orgId),
    loadMeetingsBetween(orgId, new Date(Date.now() - 90 * 86400_000).toISOString(), new Date(Date.now() + 366 * 86400_000).toISOString(), { limit: 5000 }),
  ])
  const emails = new Set(people.keys())
  const out = new Map<string, Meeting>()
  const now = Date.now()
  for (const m of rows) {
    if (m.status !== 'booked' || !bookedByYung(m, emails)) continue
    const p = people.get(m.invitee_email)
    if (!p) continue
    const cur = out.get(p.yung_id)
    const upcoming = new Date(m.start_at).getTime() >= now
    // Prefer the next upcoming meeting; otherwise the most recent past one.
    if (!cur || (upcoming && new Date(cur.start_at).getTime() < now) || (!upcoming && new Date(cur.start_at).getTime() < now && m.start_at > cur.start_at)) out.set(p.yung_id, m)
  }
  return out
}
