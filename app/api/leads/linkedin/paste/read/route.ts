// POST /api/leads/linkedin/paste/read — Gemini 3.5 Flash-Lite lists the people on a Sales
// Navigator page the person copied themselves. Nothing is saved yet; people
// already in Scout are marked so they can be left out.  Tags: LEADS SEC-AUTHZ SEC-INPUT
import { route } from '@/lib/api/handler'
import { apiContext } from '@/lib/api/context'
import { ApiError } from '@/lib/api/errors'
import { extractLeads } from '@/lib/linkedin/extract'
import { linkedinPasteReadSchema } from '@/lib/validation/schemas'
import { takeAi } from '@/lib/ai/usage'

export const maxDuration = 300 // Gemini retries + fallbacks; waiting is not billed as CPU

export const POST = route({ body: linkedinPasteReadSchema, limit: 10 }, async ({ body, supabase }) => {
  const ctx = await apiContext(['admin', 'reviewer'])
  const ai = await takeAi(supabase, ctx.organization.id, 'scout')
  const result = await extractLeads(body.text, ai.route)
  if (!result.ok) await ai.refund()
  if (!result.ok) throw new ApiError(result.status, result.status === 429 ? 'rate_limited' : result.status === 422 ? 'validation' : 'server_error', result.message)
  if (!result.leads.length) throw new ApiError(422, 'validation', 'No people with a profile link were found. Copy the page straight from Sales Navigator (Ctrl+A, Ctrl+C) and paste again.')
  const { data } = await supabase.from('linkedin_leads').select('profile_url').eq('organization_id', ctx.organization.id)
    .in('profile_url', result.leads.map((l) => l.profile_url)).returns<{ profile_url: string }[]>()
  const have = new Set((data ?? []).map((r) => r.profile_url))
  return { leads: result.leads.map((l) => ({ ...l, already: have.has(l.profile_url) })) }
})
