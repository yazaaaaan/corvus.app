// Organization context for API routes: derived from the session, never from
// the request body (PRD §12 "do not trust ... organization ID").  Tags: SEC-AUTHZ
import 'server-only'
import { getContext, type AppContext } from '@/lib/auth/context'
import { ApiError } from '@/lib/api/errors'
import type { Role } from '@/lib/types'

export async function apiContext(roles?: Role[]): Promise<AppContext> {
  const ctx = await getContext()
  if (ctx === null) throw new ApiError(401, 'unauthenticated', 'Sign in required.')
  if (ctx === 'no-membership') throw new ApiError(403, 'forbidden', 'You are not an active member of an organization.')
  if (roles && !roles.includes(ctx.role)) throw new ApiError(403, 'forbidden', 'You do not have permission to do that.')
  return ctx
}
