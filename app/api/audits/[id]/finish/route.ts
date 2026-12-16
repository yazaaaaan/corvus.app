// POST /api/audits/:id/finish — step 2: profile rewrites, or what the post
// numbers say. Reads the saved audit with the caller's own access (RLS).
// Tags: AUDIT SEC-AUTHZ SEC-SECRETS
import { route, unwrap } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { apiContext } from '@/lib/api/context'
import { requireUuid } from '@/lib/api/params'
import { findingsPostsAudit, fixProfileAudit } from '@/lib/audit/run'
import type { PostsResult, ProfileResult } from '@/lib/audit/audit'
import { loadAiCompany } from '@/lib/company/load'

export const maxDuration = 60

type Row = { organization_id: string; kind: 'profile' | 'posts'; name: string; input: string; result: ProfileResult | PostsResult }

export const POST = route<{ id: string }>({ limit: 20 }, async ({ params, supabase }) => {
  await apiContext(['admin', 'reviewer'])
  const id = requireUuid(params.id)
  const { data: a } = await supabase.from('linkedin_audits').select('organization_id, kind, name, input, result').eq('id', id).maybeSingle<Row>()
  if (!a) throw new ApiError(404, 'not_found', 'Audit not found.')
  const company = await loadAiCompany(supabase, a.organization_id, 'audit')
  let result: ProfileResult | PostsResult
  if (a.kind === 'profile') {
    const p = a.result as ProfileResult
    const r = await fixProfileAudit(a.name, a.input, p.items, company)
    if (!r.ok) { await company.ai.refund(); throw new ApiError(r.status, r.status === 429 ? 'rate_limited' : 'server_error', r.message) }
    result = { ...p, fixes: r.fixes }
  } else {
    const p = a.result as PostsResult
    const r = await findingsPostsAudit(a.name, p.posts, p.followers, company)
    if (!r.ok) { await company.ai.refund(); throw new ApiError(r.status, r.status === 429 ? 'rate_limited' : 'server_error', r.message) }
    result = { ...p, findings: r.findings }
  }
  unwrap(await supabase.rpc('finish_linkedin_audit', { p_id: id, p_result: result }))
  return { id }
})
