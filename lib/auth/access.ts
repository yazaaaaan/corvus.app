// Who may receive a sign-in link. Pure so it can be unit-tested; the route
// gathers the rows with the service role.  Tags: FR-001 FR-002
export type AccessStatus = 'member' | 'invited' | 'deactivated' | 'invite_expired' | 'not_invited'

export function decideAccess(input: {
  profile: { is_active: boolean } | null
  memberships: { status: 'active' | 'deactivated' }[]
  invitations: { expires_at: string; accepted_at: string | null; revoked_at: string | null }[]
  now?: Date
}): AccessStatus {
  const now = input.now ?? new Date()
  const pending = input.invitations.filter((i) => !i.accepted_at && !i.revoked_at)
  if (input.profile?.is_active && input.memberships.some((m) => m.status === 'active')) return 'member'
  if (pending.some((i) => new Date(i.expires_at) > now) && input.profile?.is_active !== false) return 'invited'
  if (input.profile && (!input.profile.is_active || input.memberships.length > 0)) return 'deactivated'
  if (pending.length > 0 || input.invitations.some((i) => i.revoked_at)) return 'invite_expired'
  return 'not_invited'
}

export const ACCESS_MESSAGE: Record<Exclude<AccessStatus, 'member' | 'invited'>, string> = {
  not_invited: 'This email isn’t on the team yet. Use “Request access” below; you’ll get an email once it’s approved.',
  invite_expired: 'Your invitation has expired or was withdrawn. Ask your admin to invite you again.',
  deactivated: 'Your access to this team has been removed. Contact your admin if this is a mistake.',
}

export const ACCESS_TITLE: Record<keyof typeof ACCESS_MESSAGE, string> = {
  not_invited: 'You’re not part of the team',
  invite_expired: 'Invitation expired',
  deactivated: 'Access removed',
}

/** Limits for the public sign-in-link check (per hour). */
export const LINK_LIMITS = { perNetwork: 20, perEmail: 10, unknownEmailsPerNetwork: 5 } as const
