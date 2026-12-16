// Who "we" are in AI prompts: each company's own name, one-line description,
// what it sells (with proof) and its booking link. Prompts carry placeholders
// ({{company}}, {{company_desc}}, {{knowledge}}, {{booking_url}}) that are
// filled in one pass, so text inside the profile is never re-substituted.
// Tags: LEADS SEC-INPUT
import type { AiRoute } from '@/lib/linkedin/ai'

/** `ai.route`: whose Gemini key pays for this company's call (set by loadAiCompany). */
export type Company = { name: string; tagline: string; knowledge: string; booking_url: string; ai?: { route: AiRoute } }

export const COMPANY_LIMITS = { tagline: 200, knowledge: 8000, booking_url: 300 } as const

export function withCompany(text: string, c: Company) {
  const values: Record<string, string> = {
    company: c.name.trim() || 'our company',
    company_desc: c.tagline.trim() ? `, ${c.tagline.trim()}` : '',
    knowledge: c.knowledge.trim(),
    booking_url: c.booking_url.trim(),
  }
  return text.replace(/\{\{(company|company_desc|knowledge|booking_url)\}\}/g, (_, k: string) => values[k] ?? '')
}

/** Scout needs to know what we sell and where prospects book a call. */
export function scoutMissing(c: Company): string | null {
  if (!c.knowledge.trim() || !c.booking_url.trim()) {
    return 'Scout needs your company details and booking link first. An admin adds them in Settings → Company profile.'
  }
  return null
}
