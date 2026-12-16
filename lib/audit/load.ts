// Audit reads (RLS: admins and reviewers).  Tags: AUDIT
import 'server-only'
import { createClient } from '@/lib/supabase/server'
import type { AuditKind, PostsResult, ProfileResult, Whose } from '@/lib/audit/audit'

export type AuditRow = {
  id: string; kind: AuditKind; whose: Whose; name: string; profile_url: string; score: number | null
  finished: boolean; created_by: string; created_at: string
}
export type AuditFull = AuditRow & { input: string; result: ProfileResult | PostsResult }

const COLS = 'id, kind, whose, name, profile_url, score, finished, created_by, created_at'

export async function loadAudits(orgId: string, kind: AuditKind) {
  const supabase = await createClient()
  const { data } = await supabase.from('linkedin_audits').select(COLS).eq('organization_id', orgId).eq('kind', kind)
    .order('created_at', { ascending: false }).limit(200).returns<AuditRow[]>()
  return data ?? []
}

export async function loadAudit(orgId: string, id: string) {
  const supabase = await createClient()
  const { data } = await supabase.from('linkedin_audits').select(`${COLS}, input, result`).eq('organization_id', orgId).eq('id', id).maybeSingle<AuditFull>()
  return data
}
