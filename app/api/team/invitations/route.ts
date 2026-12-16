// POST /api/team/invitations — admin invites a member.  Tags: FR-002 SEC-AUTHZ
// 1) The database authorizes the admin and records the invitation (audited).
// 2) Only then is the service-role client used to send the Supabase invite
//    email (sign-ups are disabled, so invitations are the only way in).
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { inviteSchema } from '@/lib/validation/schemas'
import { sendInvitationEmail } from '@/lib/team/invite-email'

export const POST = route({ body: inviteSchema, limit: 20 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  const invitation = unwrap(
    await supabase.rpc('invite_member', { p_organization_id: ctx.organization.id, p_email: body.email, p_role: body.role }),
  )
  const from = { invitedBy: ctx.profile.full_name || ctx.email, team: ctx.organization.name }
  return { invitation, ...(await sendInvitationEmail(body.email, from)) }
})
