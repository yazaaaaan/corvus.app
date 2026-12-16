// Company profile placeholders in AI prompts.  Tags: LEADS SEC-INPUT
import { describe, expect, it } from 'vitest'
import { scoutMissing, withCompany } from '@/lib/company/profile'
import { PROFILE_SCORE_PROMPT } from '@/lib/audit/audit'
import { WRITE_PROMPT } from '@/lib/content/ai'

const atmors = { name: 'Atmors', tagline: 'a B2B growth agency', knowledge: 'We do LinkedIn.', booking_url: 'https://calendly.com/meet-atmors/20min' }

describe('withCompany', () => {
  it('fills every placeholder, in one pass', () => {
    const out = withCompany('{{company}}{{company_desc}} | {{knowledge}} | {{booking_url}}', { ...atmors, knowledge: 'Text with {{booking_url}} inside' })
    expect(out).toBe('Atmors, a B2B growth agency | Text with {{booking_url}} inside | https://calendly.com/meet-atmors/20min')
  })
  it('keeps Atmors wording the same as before', () => {
    expect(withCompany(PROFILE_SCORE_PROMPT, atmors)).toMatch(/^You audit LinkedIn profiles for Atmors, a B2B growth agency\./)
    expect(withCompany(WRITE_PROMPT, atmors)).toMatch(/^You are a senior LinkedIn ghostwriter at Atmors\./)
  })
  it('reads well with no description or name', () => {
    expect(withCompany(PROFILE_SCORE_PROMPT, { ...atmors, name: 'Acme', tagline: '' })).toMatch(/^You audit LinkedIn profiles for Acme\./)
    expect(withCompany('at {{company}}', { ...atmors, name: ' ' })).toBe('at our company')
  })
  it('no prompt still names Atmors', async () => {
    const mods = [await import('@/lib/linkedin/message'), await import('@/lib/content/ai'), await import('@/lib/content/carousel'), await import('@/lib/audit/audit')]
    for (const m of mods) for (const [k, v] of Object.entries(m)) if (typeof v === 'string' && k.endsWith('PROMPT')) expect(v, k).not.toMatch(/Atmors/)
  })
})

describe('scoutMissing', () => {
  it('needs company details and a booking link', () => {
    expect(scoutMissing(atmors)).toBeNull()
    expect(scoutMissing({ ...atmors, knowledge: '' })).toMatch(/Company profile/)
    expect(scoutMissing({ ...atmors, booking_url: ' ' })).toMatch(/Company profile/)
  })
})
