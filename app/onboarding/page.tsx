// Signed in but no active membership: create the company you signed up for,
// accept a pending invitation, or see why access is unavailable.  Tags: FR-002 §3.2
import { redirect } from 'next/navigation'
import { getContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { AcceptInvitation } from './accept'
import { CreateCompany } from './create-company'
import { AuthShell } from '@/components/layout/auth-shell'

export const dynamic = 'force-dynamic'

export default async function Onboarding() {
  const ctx = await getContext()
  if (ctx === null) redirect('/login')
  const supabase = await createClient()
  // RLS returns only pending invitations addressed to the caller's own email (admins see their org's).
  const { data: invites } = await supabase
    .from('invitations')
    .select('id, role, expires_at, organization_id')
    .is('accepted_at', null)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .returns<{ id: string; role: string; expires_at: string; organization_id: string }[]>()
  // Already a member (e.g. the bootstrapped admin following their invite link) and nothing to accept.
  if (ctx !== 'no-membership' && !invites?.length) redirect('/')
  // Signed up from /signup and hasn't created the company yet.
  const { data: signup } = invites?.length ? { data: null } : await supabase.rpc('my_signup').maybeSingle<{ company_name: string }>()

  return (
    <AuthShell title={signup ? 'Name your company' : 'Welcome'}>
      {signup ? (
        <div className="space-y-4">
          <p className="muted">This is how your team will see it. You can change it later in Settings.</p>
          <CreateCompany suggested={signup.company_name} zones={Intl.supportedValuesOf('timeZone')} />
        </div>
      ) : invites && invites.length > 0 ? (
        <div className="space-y-3">
          <p className="muted">You have been invited to join a workspace.</p>
          {invites.map((i) => (
            <div key={i.id} className="card flex items-center justify-between gap-3">
              <span>Role: <strong className="capitalize">{i.role}</strong></span>
              <AcceptInvitation id={i.id} />
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">
          {ctx === 'no-membership'
            ? 'Your account has no active workspace membership. If you were recently deactivated or your invitation expired, ask an admin.'
            : 'You already have access.'}
        </p>
      )}
      <form action="/auth/signout" method="post" className="mt-8 border-t border-line pt-5">
        <button className="btn-ghost -ml-3">Sign out</button>
      </form>
    </AuthShell>
  )
}
