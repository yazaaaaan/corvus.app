// Resolves "who is calling, in which organization, with what role" for pages
// and route handlers. UI uses it to choose what to render; the database
// re-checks every permission independently (PRD §3.2, §10).
// Tags: FR-001 FR-002 SEC-AUTHZ
import 'server-only'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import type { Membership, Organization, Profile, Role } from '@/lib/types'

export const ORG_COOKIE = 'ot_org'

export type AppContext = {
  userId: string
  email: string
  profile: Profile
  organization: Organization
  membership: Membership
  role: Role
  memberships: (Membership & { organization: Organization })[]
}

export const getContext = cache(async (): Promise<AppContext | null | 'no-membership'> => {
  const supabase = await createClient()
  // Signature-verified JWT claims (local check, see proxy.ts). Account and
  // membership status are still re-read from the database below.
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (!claims?.sub) return null
  const user = { id: claims.sub, email: typeof claims.email === 'string' ? claims.email : null }

  const [{ data: profile }, { data: rows }] = await Promise.all([
    supabase.from('profiles').select('*').eq('user_id', user.id).maybeSingle<Profile>(),
    supabase
      .from('memberships')
      .select('*, organization:organizations(*)')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .order('created_at')
      .returns<(Membership & { organization: Organization })[]>(),
  ])
  if (!profile || !profile.is_active || !rows || rows.length === 0) return 'no-membership'

  // Selected org comes from a cookie but is only honored if the user is an active member of it.
  const preferred = (await cookies()).get(ORG_COOKIE)?.value
  const current = rows.find((m) => m.organization_id === preferred) ?? rows[0]!
  return {
    userId: user.id,
    email: user.email ?? profile.email,
    profile,
    organization: current.organization,
    membership: current,
    role: current.role,
    memberships: rows,
  }
})

/** For pages: redirect when not signed in / not a member / lacking role. */
export async function requireContext(roles?: Role[]): Promise<AppContext> {
  const ctx = await getContext()
  if (ctx === null) redirect('/login')
  if (ctx === 'no-membership') redirect('/onboarding')
  if (roles && !roles.includes(ctx.role)) redirect('/forbidden')
  return ctx
}

// Admins and reviewers: dashboard, approvals, reports, review and org-wide
// task view (DB: app.can_review). Creating tasks, closing reports, team and
// settings stay admin-only.
export const canReview = (role: Role) => role === 'admin' || role === 'reviewer'
