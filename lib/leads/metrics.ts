// Leads (Yung mirror): row types and pure helpers — sync health, "why they
// fit", decision state, labels.  Tags: LEADS
export type Signal = { code: string; label: string; value: string; evidence_url: string }

export type SyncState = {
  organization_id: string
  last_push_at: string | null
  yung_running: boolean
  sending_paused: boolean
  stats: Partial<Record<'companies' | 'prospects' | 'verified' | 'emailed' | 'replied' | 'interested', number>>
  today: Partial<Record<'drafts_waiting' | 'replies_waiting' | 'approved_queued', number>>
  last_error: string | null
}

export type LeadCompany = {
  id: string; yung_id: string; name: string; domain: string; website: string; industry: string
  location: string; company_size: string; description: string; signals: Signal[]
}

export type LeadProspect = {
  id: string; yung_id: string; company_yung_id: string; first_name: string; last_name: string; title: string
  email: string; email_status: string; linkedin_url: string; status: string; score: number | string | null
  personalization_notes: string; timezone: string
}

export type LeadOutbox = {
  id: string; yung_id: string; prospect_yung_id: string; conversation_yung_id: string; step: number | null
  kind: string; to_email: string; subject: string; body: string; status: string
  send_at: string | null; sent_at: string | null; error: string; yung_created_at: string | null
}

export type ThreadMessage = { sender: 'yung' | 'prospect'; content: string; timestamp: string }
export type LeadConversation = {
  id: string; yung_id: string; prospect_yung_id: string; channel: string; intent: string; stage: string
  status: string; thread: ThreadMessage[]; prospect_messages: number; last_prospect_at: string | null; yung_updated_at: string | null
}

export type LeadDecision = {
  id: string; outbox_yung_id: string; action: 'approve' | 'reject' | 'edit'; new_subject: string | null; new_body: string | null
  decided_by: string; decided_at: string; state: 'queued' | 'applied' | 'failed'; result_message: string | null; applied_at: string | null
}

// ------------------------------------------------------------ sync health --
export type SyncHealth = { tone: 'success' | 'warn' | 'danger'; label: string; ago: string | null }

export function ago(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} days ago`
}

/** Banner tone: amber after 10 min without a push, red after 1 h (or never). */
export function syncHealth(lastPushAt: string | null, now = Date.now()): SyncHealth {
  if (!lastPushAt) return { tone: 'danger', label: 'Yung has never synced', ago: null }
  const mins = (now - new Date(lastPushAt).getTime()) / 60_000
  const a = ago(lastPushAt, now)
  if (mins > 60) return { tone: 'danger', label: `Yung last synced ${a}`, ago: a }
  if (mins > 10) return { tone: 'warn', label: `Yung last synced ${a}`, ago: a }
  return { tone: 'success', label: `Yung synced ${a}`, ago: a }
}

// ---------------------------------------------------------- why they fit --
const FIT_ORDER = ['FUNDING_ROUND', 'YC_BACKED', 'ACCELERATOR', 'OPEN_ROLES', 'HIRING_ROLE', 'TECH_STACK', 'DECISION_MAKER_TITLE']
export const FIT_FILTERS: { code: string; label: string }[] = [
  { code: 'FUNDING_ROUND', label: 'Raised funding' },
  { code: 'YC_BACKED', label: 'YC-backed' },
  { code: 'ACCELERATOR', label: 'Accelerator' },
  { code: 'HIRING', label: 'Hiring' },
  { code: 'TECH_STACK', label: 'Tech stack' },
]

/** True when the company has the filter's signal ('HIRING' = either hiring code). */
export function hasSignal(signals: Signal[], code: string) {
  return code === 'HIRING' ? signals.some((s) => s.code === 'HIRING_ROLE' || s.code === 'OPEN_ROLES') : signals.some((s) => s.code === code)
}

function phrase(s: Signal): string {
  const v = s.value.trim()
  const short = v.length > 40 ? `${v.slice(0, 38)}…` : v
  switch (s.code) {
    case 'FUNDING_ROUND': return v ? `Raised ${short}` : 'Raised funding'
    case 'YC_BACKED': return 'YC-backed'
    case 'ACCELERATOR': return v ? `Accelerator: ${short}` : 'Accelerator-backed'
    case 'OPEN_ROLES': return v && /^\d+$/.test(v) ? `${v} open roles` : 'Hiring'
    case 'HIRING_ROLE': return v ? `Hiring: ${short}` : 'Hiring'
    case 'TECH_STACK': return v ? `Uses ${short}` : 'Tech stack known'
    case 'DECISION_MAKER_TITLE': return v ? `Founder found: ${short}` : 'Founder found'
    default: return s.label
  }
}

/** Top positive signals as short phrases ("Raised Series A", "Hiring: …"). */
export function fitReasons(signals: Signal[], max = 3): string[] {
  const out: string[] = []
  let hiring = false
  for (const code of FIT_ORDER) {
    const s = signals.find((x) => x.code === code)
    if (!s) continue
    if (code === 'HIRING_ROLE' || code === 'OPEN_ROLES') { if (hiring) continue; hiring = true }
    out.push(phrase(s))
    if (out.length >= max) break
  }
  return out
}

// ------------------------------------------------------------- decisions --
export type DecisionView =
  | { kind: 'none' }
  | { kind: 'queued' | 'stale'; action: LeadDecision['action']; at: string }
  | { kind: 'failed'; action: LeadDecision['action']; message: string }
  | { kind: 'applied'; action: LeadDecision['action'] }

const DAY = 24 * 3600_000

/**
 * What to show next to a draft, from its decisions (newest first). Yung's
 * status is the truth: a decision only "shows" until the next push reflects it.
 */
export function decisionView(decisions: LeadDecision[], now = Date.now()): DecisionView {
  const queued = decisions.filter((d) => d.state === 'queued')
  if (queued.length) {
    const d = queued[0]!
    return { kind: now - new Date(d.decided_at).getTime() > DAY ? 'stale' : 'queued', action: d.action, at: d.decided_at }
  }
  const last = decisions[0]
  if (!last) return { kind: 'none' }
  if (last.state === 'failed') return { kind: 'failed', action: last.action, message: last.result_message ?? 'Yung refused it.' }
  return { kind: 'applied', action: last.action }
}

export const ACTION_LABEL: Record<LeadDecision['action'], string> = { approve: 'Approve', reject: 'Reject', edit: 'Edit' }

// ---------------------------------------------------------------- labels --
type Tone = 'neutral' | 'info' | 'warn' | 'danger' | 'success'

export const EMAIL_STATUS: Record<string, { label: string; tone: Tone }> = {
  verified: { label: 'Verified', tone: 'success' },
  risky: { label: 'Risky (catch-all)', tone: 'warn' },
  guess: { label: 'Guess', tone: 'neutral' },
  invalid: { label: 'Invalid', tone: 'danger' },
}
export const emailStatus = (s: string) => EMAIL_STATUS[s] ?? { label: 'Not found', tone: 'neutral' as Tone }

export const STAGES = ['initial_outreach', 'engaged', 'qualifying', 'presenting', 'negotiating', 'closing', 'closed_won', 'closed_lost'] as const
const STAGE_LABEL: Record<string, string> = {
  initial_outreach: 'Initial outreach', engaged: 'Engaged', qualifying: 'Qualifying', presenting: 'Presenting',
  negotiating: 'Negotiating', closing: 'Closing', closed_won: 'Won', closed_lost: 'Lost',
}
const PROSPECT_STATUS_LABEL: Record<string, string> = {
  new: 'New', contacted: 'Contacted', replied: 'Replied', meeting: 'Meeting', closed: 'Closed', lost: 'Lost', opted_out: 'Opted out',
}
export const stageLabel = (s: string) => STAGE_LABEL[s] ?? PROSPECT_STATUS_LABEL[s] ?? (s ? s.replace(/_/g, ' ') : '—')
export function stageTone(s: string): Tone {
  if (s === 'closing' || s === 'closed_won' || s === 'negotiating') return 'success'
  if (s === 'closed_lost' || s === 'lost' || s === 'opted_out') return 'neutral'
  if (s === 'presenting' || s === 'qualifying' || s === 'engaged' || s === 'replied' || s === 'meeting') return 'info'
  return 'neutral'
}

const INTENT_LABEL: Record<string, { label: string; tone: Tone }> = {
  interested: { label: 'Interested', tone: 'success' },
  question: { label: 'Question', tone: 'info' },
  objection: { label: 'Objection', tone: 'warn' },
  escalate: { label: 'Needs you', tone: 'danger' },
  not_interested: { label: 'Not interested', tone: 'neutral' },
  unsubscribe: { label: 'Unsubscribed', tone: 'neutral' },
  ooo: { label: 'Out of office', tone: 'neutral' },
  wrong_person: { label: 'Wrong person', tone: 'neutral' },
}
export const intentMeta = (i: string) => INTENT_LABEL[i] ?? { label: i ? i.replace(/_/g, ' ') : 'No reply yet', tone: 'neutral' as Tone }

/** Conversations worth a human's eyes first. */
export const isHot = (c: Pick<LeadConversation, 'intent' | 'stage'>) =>
  c.intent === 'escalate' || c.intent === 'interested' || c.stage === 'closing'

const OUTBOX_LABEL: Record<string, { label: string; tone: Tone }> = {
  pending_review: { label: 'Waiting for approval', tone: 'warn' },
  approved: { label: 'Approved — scheduled', tone: 'info' },
  sending: { label: 'Sending', tone: 'info' },
  sent: { label: 'Sent', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  failed: { label: "Didn't send", tone: 'danger' },
}
export const outboxMeta = (s: string) => OUTBOX_LABEL[s] ?? { label: s || '—', tone: 'neutral' as Tone }

export const personName = (p: Pick<LeadProspect, 'first_name' | 'last_name'> | undefined) =>
  p ? [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Unnamed' : 'Unknown person'

/** Funnel steps from Yung's own numbers. */
export function funnel(stats: SyncState['stats']) {
  return [
    { k: 'companies', label: 'Companies found', n: stats.companies ?? 0 },
    { k: 'prospects', label: 'Founders found', n: stats.prospects ?? 0 },
    { k: 'verified', label: 'Verified emails', n: stats.verified ?? 0 },
    { k: 'emailed', label: 'Emailed', n: stats.emailed ?? 0 },
    { k: 'replied', label: 'Replied', n: stats.replied ?? 0 },
    { k: 'interested', label: 'Interested / closing', n: stats.interested ?? 0 },
  ]
}

/** Score as a whole number, or null. */
export function scoreOf(v: number | string | null): number | null {
  const n = typeof v === 'string' ? Number(v) : v
  return n == null || !Number.isFinite(n) ? null : Math.round(n)
}

/** True for a parseable date string (Yung's thread timestamps are free-form). */
export const isDate = (s: string | null | undefined): s is string => !!s && !Number.isNaN(new Date(s).getTime())
