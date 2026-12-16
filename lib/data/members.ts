// Org member directory (RLS: only members of the same org are visible).  Tags: FR-002
import 'server-only'
import { createClient } from '@/lib/supabase/server'
import type { Role } from '@/lib/types'

export type MemberRow = { user_id: string; role: Role; status: 'active' | 'deactivated'; removed: boolean; name: string; email: string }

export async function getMembers(orgId: string): Promise<MemberRow[]> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('memberships')
    .select('user_id, role, status, removed_at, profile:profiles(full_name, email)')
    .eq('organization_id', orgId)
    .order('created_at')
    .returns<{ user_id: string; role: Role; status: 'active' | 'deactivated'; removed_at: string | null; profile: { full_name: string; email: string } | null }[]>()
  return (data ?? []).map((m) => ({
    user_id: m.user_id,
    role: m.role,
    status: m.status,
    removed: m.removed_at !== null, // hidden from Team; names still show in history
    name: m.profile?.full_name || m.profile?.email || 'Unknown',
    email: m.profile?.email ?? '',
  }))
}

export function nameMap(members: MemberRow[]) {
  return new Map(members.map((m) => [m.user_id, m.name]))
}
