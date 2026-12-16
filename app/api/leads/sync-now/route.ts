// POST /api/leads/sync-now — admins and reviewers ask the laptop for a fresh
// Yung snapshot. Only leaves a request (the sync script checks every 10 s);
// it never starts, stops or changes Yung.  Tags: LEADS SEC-AUTHZ
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'

export const POST = route({ limit: 20 }, async ({ supabase }) => {
  const ctx = await apiContext(['admin', 'reviewer'])
  return unwrap(await supabase.rpc('request_yung_sync', { p_organization_id: ctx.organization.id }))
})
