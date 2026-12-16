// POST /api/audits — step 1 of a LinkedIn audit: score a profile, or read and
// rank pasted post analytics, then save it. Step 2 is /api/audits/:id/finish.
// The database re-checks the caller is an admin or reviewer.  Tags: AUDIT SEC-AUTHZ SEC-SECRETS
import { route, unwrap } from '@/lib/api/handler'
import { ApiError } from '@/lib/api/errors'
import { apiContext } from '@/lib/api/context'
import { readPostsAudit, scoreProfileAudit } from '@/lib/audit/run'
import { auditCreateSchema } from '@/lib/validation/schemas'
import { loadAiCompany } from '@/lib/company/load'

export const maxDuration = 60

const code = (s: number) => (s === 429 ? 'rate_limited' : s === 422 ? 'validation' : 'server_error')

export const POST = route({ body: auditCreateSchema, limit: 20, maxBytes: 128 * 1024 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin', 'reviewer'])
  const company = await loadAiCompany(supabase, ctx.organization.id, 'audit')
  const r = body.kind === 'profile'
    ? await scoreProfileAudit(body.name, body.input, { banner: body.banner, photo: body.photo, featured: body.featured }, company)
    : await readPostsAudit(body.input, body.followers, company)
  if (!r.ok) { await company.ai.refund(); throw new ApiError(r.status, code(r.status), r.message) }
  const score = 'total' in r.result ? r.result.total : null
  const row = unwrap(await supabase.rpc('save_linkedin_audit', {
    p_organization_id: ctx.organization.id, p_kind: body.kind, p_whose: body.whose, p_name: body.name,
    p_profile_url: body.profile_url, p_input: body.input, p_result: r.result, p_score: score,
  })) as { id: string }
  return { id: row.id }
})
