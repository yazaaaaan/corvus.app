// Outreach tracker reads (RLS: members of the organization only).  Tags: OUTREACH
import 'server-only'
import { createClient } from '@/lib/supabase/server'
import { addDays, dateInZone } from '@/lib/dates'
import { isoDate } from '@/lib/validation/schemas'
import type { OutreachId, OutreachLog } from '@/lib/outreach/metrics'

export async function loadIds(orgId: string) {
  const supabase = await createClient()
  const { data } = await supabase.from('outreach_ids').select('*').eq('organization_id', orgId).order('code').returns<OutreachId[]>()
  return data ?? []
}

export async function loadLogs(orgId: string, from: string, to: string) {
  const supabase = await createClient()
  const { data } = await supabase.from('outreach_logs').select('*').eq('organization_id', orgId)
    .gte('log_date', from).lte('log_date', to).order('log_date').limit(5000).returns<OutreachLog[]>()
  return data ?? []
}

/** Most recent logged day per ID, on or before `upTo` (looks back 60 days). */
export async function lastLogged(orgId: string, upTo: string) {
  const supabase = await createClient()
  const { data } = await supabase.from('outreach_logs').select('outreach_id, log_date').eq('organization_id', orgId)
    .gte('log_date', addDays(upTo, -60)).lte('log_date', upTo).order('log_date', { ascending: false }).limit(5000)
    .returns<{ outreach_id: string; log_date: string }[]>()
  const last = new Map<string, string>()
  for (const r of data ?? []) if (!last.has(r.outreach_id)) last.set(r.outreach_id, r.log_date)
  return last
}

/** The day being viewed: ?date= if valid and not in the future, else today (org time zone). */
export function pickDate(raw: string | undefined, timeZone: string) {
  const today = dateInZone(timeZone)
  const d = raw && isoDate.safeParse(raw).success ? raw : today
  return { today, date: d > today ? today : d }
}
