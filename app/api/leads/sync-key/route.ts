// POST   /api/leads/sync-key — admin creates a Yung sync key (returned once).
// DELETE /api/leads/sync-key — admin revokes it.
// Tags: LEADS SEC-AUTHZ SEC-SECRETS (checked in create/revoke_yung_sync_key)
import { NextResponse } from 'next/server'
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'

export const POST = route({ limit: 10 }, async ({ supabase }) => {
  const ctx = await apiContext(['admin'])
  const key = unwrap(await supabase.rpc('create_yung_sync_key', { p_organization_id: ctx.organization.id })) as string
  // Never cache a response that carries the key.
  return NextResponse.json({ data: { key } }, { headers: { 'Cache-Control': 'no-store' } })
})

export const DELETE = route({ limit: 10 }, async ({ supabase }) => {
  const ctx = await apiContext(['admin'])
  unwrap(await supabase.rpc('revoke_yung_sync_key', { p_organization_id: ctx.organization.id }))
  return { revoked: true }
})
