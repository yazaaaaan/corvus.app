// Sends the sign-in email for a recorded invitation (team invites and approved
// join requests). Only call after the database has authorized and recorded the
// invitation. Someone who already has an account (e.g. a removed member asked
// back) gets a one-time sign-in link to the accept page instead.
// The sender's name and the team name go to Supabase as {{ .Data.invited_by }}
// and {{ .Data.team }} for the "Invite user" email template.
// Tags: FR-002 SEC-AUTHZ
import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { appOrigin, serverEnv } from '@/lib/server-env'
import { publicEnv } from '@/lib/env'
import { describeSupabaseKey } from '@/lib/supabase/key-info'

export type InviteEmailIssue = 'not_configured' | 'bad_key' | 'already_registered' | 'send_failed'
export type InviteEmailResult = {
  email_sent: boolean
  email_issue: InviteEmailIssue | null
  /** Admin-only: the key KIND (never the key) and Supabase's status/code. */
  diagnostics?: { configured_key: string; supabase_error: string | null }
}

export async function sendInvitationEmail(email: string, from?: { invitedBy: string; team: string }): Promise<InviteEmailResult> {
  let emailSent = false
  let emailIssue: InviteEmailIssue | null = null
  let lastError: string | null = null
  if (!serverEnv().SUPABASE_SERVICE_ROLE_KEY) {
    emailIssue = 'not_configured'
    console.error('[invite] SUPABASE_SERVICE_ROLE_KEY is not set; invitation email not sent')
  } else {
    const redirectTo = `${appOrigin()}/auth/callback?next=/onboarding`
    let { error } = await createAdminClient().auth.admin.inviteUserByEmail(email, {
      redirectTo,
      ...(from ? { data: { invited_by: from.invitedBy, team: from.team } } : {}),
    })
    if (error && /already|registered|exists/i.test(error.message)) {
      ;({ error } = await createClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
        .auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: redirectTo } }))
    }
    emailSent = !error
    if (error) {
      lastError = `${error.status ?? '?'} ${error.code ?? ''}`.trim()
      // Link throttled (one per minute per email): they can still sign in and accept in-app.
      emailIssue = error.status === 429 || /already|registered|exists/i.test(error.message)
        ? 'already_registered'
        : error.status === 401 || error.status === 403 || /not allowed|not_admin|invalid api key|jwt/i.test(`${error.code} ${error.message}`)
          ? 'bad_key'
          : 'send_failed'
      console.error('[invite] invitation email failed:', error.status, error.code, error.message)
    }
  }
  const diagnostics = emailIssue && emailIssue !== 'already_registered'
    ? { configured_key: describeSupabaseKey(serverEnv().SUPABASE_SERVICE_ROLE_KEY), supabase_error: lastError }
    : undefined
  return { email_sent: emailSent, email_issue: emailIssue, diagnostics }
}
