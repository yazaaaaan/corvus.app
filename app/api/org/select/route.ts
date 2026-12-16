// POST /api/org/select — choose the active organization (only one you belong to).  Tags: SEC-AUTHZ
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { route } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { ApiError } from '@/lib/api/errors'
import { ORG_COOKIE } from '@/lib/auth/context'

export const POST = route({ body: z.object({ organization_id: z.uuid() }) }, async ({ body }) => {
  const ctx = await apiContext()
  if (!ctx.memberships.some((m) => m.organization_id === body.organization_id)) {
    throw new ApiError(404, 'not_found', 'Organization not found.')
  }
  const res = NextResponse.json({ data: { ok: true } })
  res.cookies.set(ORG_COOKIE, body.organization_id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  })
  return res
})
