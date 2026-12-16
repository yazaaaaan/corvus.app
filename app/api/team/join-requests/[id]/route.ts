// POST /api/team/join-requests/:id — the team owner approves or rejects a
// request to join. Approving records a member invitation in the database
// (decide_join_request) and then emails them a sign-in link.
// Tags: FR-001 FR-002 SEC-AUTHZ
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { requireUuid } from '@/lib/api/params'
import { joinDecisionSchema } from '@/lib/validation/schemas'
import { sendInvitationEmail } from '@/lib/team/invite-email'

export const POST = route<{ id: string }, typeof joinDecisionSchema>({ body: joinDecisionSchema, limit: 60 }, async ({ params, body, supabase }) => {
  const ctx = await apiContext(['admin'])
  const result = unwrap(
    await supabase.rpc('decide_join_request', { p_request_id: requireUuid(params.id), p_approve: body.decision === 'approve' }),
  ) as { status: 'approved' | 'rejected'; email: string; invitation_id: string | null }
  if (result.status !== 'approved') return result
  const from = { invitedBy: ctx.profile.full_name || ctx.email, team: ctx.organization.name }
  return { ...result, ...(await sendInvitationEmail(result.email, from)) }
})
