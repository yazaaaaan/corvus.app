// Loads the caller's company profile with their own access (RLS: admins and
// reviewers). Server only.  Tags: LEADS SEC-AUTHZ
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Company } from '@/lib/company/profile'
import { takeAi, type AiFeature, type AiTake } from '@/lib/ai/usage'

export type CompanyProfileRow = { tagline: string; knowledge: string; booking_url: string; updated_at: string }

export async function loadCompany(supabase: SupabaseClient, organizationId: string): Promise<Company & { ai_enabled: boolean }> {
  const [{ data: org }, { data: profile }] = await Promise.all([
    supabase.from('organizations').select('name, ai_enabled').eq('id', organizationId).maybeSingle<{ name: string; ai_enabled: boolean }>(),
    supabase.from('company_profiles').select('tagline, knowledge, booking_url').eq('organization_id', organizationId)
      .maybeSingle<Pick<CompanyProfileRow, 'tagline' | 'knowledge' | 'booking_url'>>(),
  ])
  return {
    name: org?.name ?? '', ai_enabled: org?.ai_enabled ?? false,
    tagline: profile?.tagline ?? '', knowledge: profile?.knowledge ?? '', booking_url: profile?.booking_url ?? '',
  }
}

/**
 * The company, for one AI call: takes one AI action (refused if AI is off or
 * the month's allowance is used up) and says whose key to use. Call
 * `ai.refund()` if the AI call fails.
 */
export async function loadAiCompany(supabase: SupabaseClient, organizationId: string, feature: AiFeature): Promise<Company & { ai: AiTake }> {
  const [company, ai] = await Promise.all([loadCompany(supabase, organizationId), takeAi(supabase, organizationId, feature)])
  return { ...company, ai }
}
