// GET /api/me — current profile, membership and role.   Tags: FR-001 §12
import { route } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'

export const GET = route({}, async () => {
  const ctx = await apiContext()
  return {
    user_id: ctx.userId,
    email: ctx.email,
    full_name: ctx.profile.full_name,
    role: ctx.role,
    organization: { id: ctx.organization.id, name: ctx.organization.name, timezone: ctx.organization.timezone },
    organizations: ctx.memberships.map((m) => ({ id: m.organization_id, name: m.organization.name, role: m.role })),
  }
})
