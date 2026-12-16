// Brain stories for a person we write for. An in-house person is linked to the
// team member with the same name (first and last name, any case), and the
// writer reads that member's Brain answers. Clients have no Corvus account, so
// they get none until they are interviewed.  Tags: CONTENT BRAIN SEC-AUTHZ
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Story } from '@/lib/content/ai'

const norm = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Pure: the member whose name matches the person's name, if exactly one does. */
export function matchMember(personName: string, members: { user_id: string; full_name: string }[]): string | null {
  const want = norm(personName)
  if (!want) return null
  const hits = members.filter((m) => norm(m.full_name) === want)
  return hits.length === 1 ? hits[0]!.user_id : null
}

/** Read with the caller's own access (RLS: members of the workspace). */
export async function storiesFor(supabase: SupabaseClient, organizationId: string, person: { kind: string; name: string }): Promise<Story[]> {
  if (person.kind !== 'inhouse') return []
  const { data: members } = await supabase.from('memberships').select('user_id, profile:profiles!inner(full_name)')
    .eq('organization_id', organizationId).eq('status', 'active')
    .returns<{ user_id: string; profile: { full_name: string } }[]>()
  const userId = matchMember(person.name, (members ?? []).map((m) => ({ user_id: m.user_id, full_name: m.profile.full_name })))
  if (!userId) return []
  const { data } = await supabase.from('brain_entries').select('topic, question, answer')
    .eq('organization_id', organizationId).eq('user_id', userId).order('created_at', { ascending: false }).limit(60)
  return (data ?? []) as Story[]
}
