// "Who" behind a day's Outreach numbers: the Scout prospects each sending ID
// sent a request to, got accepted by, messaged, followed up and heard back
// from on one day (organization time zone). RLS: admins and reviewers only;
// others get an empty list.  Tags: OUTREACH LEADS
import 'server-only'
import { createClient } from '@/lib/supabase/server'
import { addDays, zonedLocalToUtc } from '@/lib/dates'

export type DayAction = 'requests' | 'accepted' | 'dms' | 'followups' | 'replies'
export const DAY_ACTIONS: { key: DayAction; label: string }[] = [
  { key: 'requests', label: 'Requests' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'dms', label: 'DMs' },
  { key: 'followups', label: 'Follow-ups' },
  { key: 'replies', label: 'Replies' },
]
export type DayPeople = Record<DayAction, string[]>
const empty = (): DayPeople => ({ requests: [], accepted: [], dms: [], followups: [], replies: [] })

type LeadRow = { id: string; name: string; outreach_id: string | null; tried_ids: string[]; attempt: number; requested_at: string | null; accepted_at: string | null }
type MsgRow = { direction: 'out' | 'in'; kind: string; attempt: number; lead: Pick<LeadRow, 'name' | 'outreach_id' | 'tried_ids' | 'attempt'> | null }

/** Map of sending ID ('' = no ID) → the people per action on that day. */
export async function loadScoutDay(orgId: string, date: string, timeZone: string) {
  const from = zonedLocalToUtc(`${date}T00:00`, timeZone)
  const to = zonedLocalToUtc(`${addDays(date, 1)}T00:00`, timeZone)
  const supabase = await createClient()
  const cols = 'id, name, outreach_id, tried_ids, attempt, requested_at, accepted_at'
  const [req, acc, msgs] = await Promise.all([
    supabase.from('linkedin_leads').select(cols).eq('organization_id', orgId).gte('requested_at', from).lt('requested_at', to).limit(5000).returns<LeadRow[]>(),
    supabase.from('linkedin_leads').select(cols).eq('organization_id', orgId).gte('accepted_at', from).lt('accepted_at', to).limit(5000).returns<LeadRow[]>(),
    supabase.from('linkedin_messages').select('direction, kind, attempt, lead:linkedin_leads(name, outreach_id, tried_ids, attempt)')
      .eq('organization_id', orgId).gte('created_at', from).lt('created_at', to).limit(10000).returns<MsgRow[]>(),
  ])
  const by = new Map<string, DayPeople>()
  const put = (id: string | null, action: DayAction, name: string) => {
    const k = id ?? ''
    if (!by.has(k)) by.set(k, empty())
    const list = by.get(k)![action]
    if (!list.includes(name)) list.push(name)
  }
  for (const l of req.data ?? []) put(l.outreach_id, 'requests', l.name)
  for (const l of acc.data ?? []) put(l.outreach_id, 'accepted', l.name)
  for (const m of msgs.data ?? []) {
    if (!m.lead) continue
    // A message from an earlier try belongs to the ID that made that try.
    const id = m.attempt === m.lead.attempt ? m.lead.outreach_id : (m.lead.tried_ids[m.attempt - 1] ?? m.lead.outreach_id)
    put(id, m.direction === 'in' ? 'replies' : m.kind === 'followup' ? 'followups' : 'dms', m.lead.name)
  }
  for (const v of by.values()) for (const a of DAY_ACTIONS) v[a.key].sort((x, y) => x.localeCompare(y))
  return by
}
