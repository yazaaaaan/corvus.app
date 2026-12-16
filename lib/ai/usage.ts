// One AI action per AI request: taken from the company's allowance before the
// call (ai_take), given back if the call fails (ai_refund). Decides whose key
// pays: house (Atmors), shared (within the monthly limit) or the company's own.
// Server only; an own key is read with the service role and never leaves the server.
// Tags: SEC-SECRETS SEC-ABUSE
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ApiError } from '@/lib/api/errors'
import { createAdminClient } from '@/lib/supabase/admin'
import type { AiRoute } from '@/lib/linkedin/ai'

export type AiFeature = 'scout' | 'content' | 'audit'
export type AiTake = { route: AiRoute; refund: () => Promise<void>; used: number; limit: number | null }

type Taken = { event_id: string; route: 'house' | 'shared' | 'own'; used: number; limit: number | null }

export async function takeAi(supabase: SupabaseClient, organizationId: string, feature: AiFeature): Promise<AiTake> {
  const { data, error } = await supabase.rpc('ai_take', { p_organization_id: organizationId, p_feature: feature })
  if (error) {
    if (error.code === 'OT429') throw new ApiError(429, 'rate_limited', capitalise(error.message))
    if (error.code === 'OT403') throw new ApiError(403, 'forbidden', capitalise(error.message))
    throw new ApiError(500, 'server_error', 'Couldn’t check your AI allowance. Try again.')
  }
  const t = data as Taken
  const refund = async () => {
    const { error: e } = await supabase.rpc('ai_refund', { p_event_id: t.event_id })
    if (e) console.error('[ai] refund failed', e.code)
  }
  let route: AiRoute = { kind: t.route === 'house' ? 'house' : 'shared' }
  if (t.route === 'own') {
    const { data: key } = await createAdminClient().rpc('company_ai_key', { p_organization_id: organizationId })
    if (typeof key !== 'string' || !key) { await refund(); throw new ApiError(503, 'server_error', 'Your company’s Gemini key couldn’t be read. Add it again in Settings → AI.') }
    route = { kind: 'own', orgId: organizationId, apiKey: key }
  }
  return { route, refund, used: t.used, limit: t.limit }
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? '' : '.')
