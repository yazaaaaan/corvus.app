// POST /api/settings/ai — admin: add or replace the company's own Gemini key.
// It's checked with Google first, then kept encrypted in Supabase Vault
// (set_company_ai_key) and never sent back. DELETE removes it.
// Tags: SEC-AUTHZ SEC-SECRETS (admin re-checked in the database)
import { z } from 'zod'
import { route, unwrap } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { ApiError } from '@/lib/api/errors'

const schema = z.object({ key: z.string().trim().min(20, 'Paste the whole key').max(300).regex(/^\S+$/, 'The key has no spaces; paste it again') }).strict()

async function checkWithGoogle(key: string): Promise<string | null> {
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
      headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(10_000), cache: 'no-store',
    })
    if (res.ok) return null
    if (res.status === 400 || res.status === 401 || res.status === 403) return 'Google didn’t accept that key. Copy it again from Google AI Studio.'
    return `Google answered HTTP ${res.status}. Try again in a minute.`
  } catch {
    return 'Couldn’t reach Google to check the key. Try again.'
  }
}

export const POST = route<Record<string, never>, typeof schema>({ body: schema, limit: 6 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin'])
  const problem = await checkWithGoogle(body.key)
  if (problem) throw new ApiError(422, 'validation', problem)
  unwrap(await supabase.rpc('set_company_ai_key', { p_organization_id: ctx.organization.id, p_key: body.key }))
  return { ok: true }
})

export const DELETE = route({ limit: 6 }, async ({ supabase }) => {
  const ctx = await apiContext(['admin'])
  unwrap(await supabase.rpc('remove_company_ai_key', { p_organization_id: ctx.organization.id }))
  return { ok: true }
})
