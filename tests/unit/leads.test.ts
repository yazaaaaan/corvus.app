// Leads helpers: sync health, why-they-fit, decision state, input schema.  Tags: LEADS
import { describe, expect, it } from 'vitest'
import { decisionView, fitReasons, hasSignal, syncHealth, type LeadDecision, type Signal } from '@/lib/leads/metrics'
import { leadDecisionSchema } from '@/lib/validation/schemas'

const NOW = Date.parse('2026-11-03T12:00:00Z')
const minsAgo = (m: number) => new Date(NOW - m * 60_000).toISOString()
const sig = (code: string, value = ''): Signal => ({ code, label: code, value, evidence_url: '' })
const dec = (state: LeadDecision['state'], action: LeadDecision['action'], at: string, msg: string | null = null): LeadDecision => ({
  id: `${state}-${at}`, outbox_yung_id: 'o1', action, new_subject: null, new_body: null, decided_by: 'u', decided_at: at,
  state, result_message: msg, applied_at: null,
})

describe('sync health', () => {
  it('is fine under 10 minutes, amber after, red after an hour or never', () => {
    expect(syncHealth(minsAgo(3), NOW).tone).toBe('success')
    expect(syncHealth(minsAgo(11), NOW).tone).toBe('warn')
    expect(syncHealth(minsAgo(61), NOW).tone).toBe('danger')
    expect(syncHealth(null, NOW)).toMatchObject({ tone: 'danger', label: 'Yung has never synced' })
    expect(syncHealth(minsAgo(25), NOW).label).toBe('Yung last synced 25 min ago')
  })
})

describe('why they fit', () => {
  it('orders the strongest signals first and merges hiring', () => {
    const s = [sig('TECH_STACK', 'React'), sig('HIRING_ROLE', 'Head of Growth'), sig('OPEN_ROLES', '7'), sig('FUNDING_ROUND', 'Series A'), sig('BLOG_STALE', '1')]
    expect(fitReasons(s)).toEqual(['Raised Series A', '7 open roles', 'Uses React'])
    expect(fitReasons([sig('YC_BACKED')])).toEqual(['YC-backed'])
    expect(fitReasons([sig('CONTACT_FOUND', 'x')])).toEqual([])
  })

  it('filters by signal, with hiring covering both codes', () => {
    expect(hasSignal([sig('OPEN_ROLES', '2')], 'HIRING')).toBe(true)
    expect(hasSignal([sig('TECH_STACK', 'x')], 'FUNDING_ROUND')).toBe(false)
  })
})

describe('decision state', () => {
  it('queued, stale after 24 h, failed with Yung message, or applied', () => {
    expect(decisionView([], NOW)).toEqual({ kind: 'none' })
    expect(decisionView([dec('queued', 'approve', minsAgo(5))], NOW)).toMatchObject({ kind: 'queued', action: 'approve' })
    expect(decisionView([dec('queued', 'approve', minsAgo(25 * 60))], NOW).kind).toBe('stale')
    expect(decisionView([dec('failed', 'reject', minsAgo(5), 'Already sent')], NOW)).toEqual({ kind: 'failed', action: 'reject', message: 'Already sent' })
    expect(decisionView([dec('applied', 'edit', minsAgo(5))], NOW)).toEqual({ kind: 'applied', action: 'edit' })
    // A queued decision wins over an older failed one.
    expect(decisionView([dec('failed', 'edit', minsAgo(9)), dec('queued', 'approve', minsAgo(1))], NOW).kind).toBe('queued')
  })
})

describe('decision input', () => {
  it('caps bulk approvals and requires an edit body', () => {
    expect(leadDecisionSchema.safeParse({ action: 'approve', ids: ['abc123'] }).success).toBe(true)
    expect(leadDecisionSchema.safeParse({ action: 'approve', ids: Array.from({ length: 11 }, (_, i) => `id${i}`) }).success).toBe(false)
    expect(leadDecisionSchema.safeParse({ action: 'approve', ids: ['../etc'] }).success).toBe(false)
    expect(leadDecisionSchema.safeParse({ action: 'edit', ids: ['a', 'b'], subject: 'S', body: 'B' }).success).toBe(false)
    expect(leadDecisionSchema.safeParse({ action: 'edit', ids: ['a'], subject: 'S', body: '   ' }).success).toBe(false)
    expect(leadDecisionSchema.safeParse({ action: 'send', ids: ['a'] }).success).toBe(false)
  })
})

