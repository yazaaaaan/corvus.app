// Outreach tracker maths: daily totals, "needs attention" alerts, analysis
// periods and the 0–100 potential score. Pure functions (unit-tested).
// Tags: OUTREACH
import { addDays } from '@/lib/dates'

export const METRICS = [
  { k: 'sent', label: 'Connection requests sent', short: 'Sent' },
  { k: 'accepted', label: 'Requests accepted', short: 'Accepted' },
  { k: 'messages', label: 'First messages sent', short: 'Messages' },
  { k: 'replies', label: 'Replies received', short: 'Replies' },
  { k: 'positive', label: 'Positive replies', short: 'Positive' },
  { k: 'followups', label: 'Follow-ups sent', short: 'Follow-ups' },
  { k: 'comments', label: 'Comments made', short: 'Comments' },
] as const
export type MetricKey = (typeof METRICS)[number]['k']
export type Totals = Record<MetricKey, number>

export const MARKETS = ['US East', 'US West & Central', 'Canada', 'UK', 'Europe', 'Australia & NZ', 'Other']
export const NICHES = ['AI', 'Fintech', 'Consultants', 'Mixed', 'Other']
export const NOTE_TAGS = ['LinkedIn warning', 'Weekly limit hit', 'Low acceptance']
export const ID_STATUSES = ['active', 'restricted', 'logged_out', 'banned', 'retired'] as const
export type IdStatus = (typeof ID_STATUSES)[number]
export const STATUS_META: Record<IdStatus, { label: string; tone: string }> = {
  active: { label: 'Active', tone: 'tone-success' },
  restricted: { label: 'Restricted', tone: 'tone-warn' },
  logged_out: { label: 'Not logged in', tone: 'tone-warn' },
  banned: { label: 'Banned', tone: 'tone-danger' },
  retired: { label: 'Retired', tone: 'tone-neutral' },
}

export type OutreachId = {
  id: string; code: string; person: string; profile_url: string; login_email: string; password_location: string
  market: string; niche: string; saved_search: string; daily_target: number; notes: string
  status: IdStatus; status_since: string; created_at: string
}
export type OutreachLog = Totals & { id: string; outreach_id: string; log_date: string; notes: string; logged_by: string; updated_at: string }

export const emptyTotals = (): Totals => ({ sent: 0, accepted: 0, messages: 0, replies: 0, positive: 0, followups: 0, comments: 0 })
export function sumLogs(logs: Partial<Totals>[]): Totals {
  const t = emptyTotals()
  for (const l of logs) for (const m of METRICS) t[m.k] += Number(l[m.k]) || 0
  return t
}

const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay()
export const isWorkday = (d: string) => dow(d) !== 0 && dow(d) !== 6
export const mondayOf = (d: string) => addDays(d, -((dow(d) + 6) % 7))
/** Working days strictly between a and b. */
export function workdaysBetween(a: string, b: string) {
  let c = 0
  for (let d = addDays(a, 1); d < b; d = addDays(d, 1)) if (isWorkday(d)) c++
  return c
}
export function workdays(from: string, to: string) {
  let c = 0
  for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkday(d)) c++
  return c
}
export const rate = (a: number, b: number) => (b ? a / b : null)
export const fmtPct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '–' : `${Math.round(v * 1000) / 10}%`)

/** One day's picture: live IDs, rows to show, totals and who has logged. */
export function dayData(ids: OutreachId[], logs: OutreachLog[], date: string) {
  const by = new Map(logs.filter((l) => l.log_date === date).map((l) => [l.outreach_id, l]))
  const live = ids.filter((i) => i.status === 'active')
  const rows = ids.filter((i) => i.status === 'active' || by.has(i.id))
  return {
    by, live, rows,
    target: live.reduce((a, i) => a + i.daily_target, 0),
    tot: sumLogs([...by.values()]),
    logged: live.filter((i) => by.has(i.id)).length,
    // Logged with at least one request sent; a zero log doesn't count as progress.
    sending: live.filter((i) => (by.get(i.id)?.sent ?? 0) > 0).length,
  }
}

export type Alert = { tone: 'danger' | 'warn'; code: string; person: string; text: string }
/** Only what needs action: IDs gone quiet, LinkedIn warnings, paused IDs. */
export function buildAlerts(ids: OutreachId[], logs: OutreachLog[], date: string, lastLogged: Map<string, string>): Alert[] {
  const d = dayData(ids, logs, date)
  const out: Alert[] = []
  for (const i of d.live) {
    const last = lastLogged.get(i.id)
    if (!last || d.by.has(i.id)) continue
    const gap = workdaysBetween(last, date)
    if (gap >= 2) out.push({ tone: 'danger', code: i.code, person: i.person, text: `no log for ${gap} working days. Check if LinkedIn restricted it.` })
  }
  for (const l of d.by.values()) {
    if (!/warning|restrict|limit/i.test(l.notes)) continue
    const i = ids.find((x) => x.id === l.outreach_id)
    out.push({ tone: 'warn', code: i?.code ?? '', person: i?.person ?? '', text: l.notes })
  }
  for (const i of ids.filter((x) => x.status === 'restricted')) {
    out.push({ tone: 'warn', code: i.code, person: i.person, text: `paused since ${i.status_since}` })
  }
  for (const i of ids.filter((x) => x.status === 'logged_out')) {
    out.push({ tone: 'warn', code: i.code, person: i.person, text: `not logged in since ${i.status_since}. Log back in, then reactivate it.` })
  }
  return out
}

// ---- analysis -------------------------------------------------------------
export type Period = 'day' | 'week' | 'month'
export const PERIODS: Period[] = ['day', 'week', 'month']
/** Fewer requests than this in a period = not enough data to rate an ID. */
export const MIN_SENT: Record<Period, number> = { day: 5, week: 20, month: 40 }

const monthStart = (d: string) => `${d.slice(0, 8)}01`
function monthEnd(d: string) {
  const x = new Date(`${monthStart(d)}T00:00:00Z`)
  x.setUTCMonth(x.getUTCMonth() + 1)
  x.setUTCDate(0)
  return x.toISOString().slice(0, 10)
}
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o })
export const fmtDay = (d: string) => fmt(d, { weekday: 'short', day: 'numeric', month: 'short' })
export const fmtLong = (d: string) => fmt(d, { weekday: 'long', day: 'numeric', month: 'short' })

export type Range = { from: string; to: string; pFrom: string; pTo: string; title: string; vs: string; chartFrom: string; chartTo: string }
export function periodRange(p: Period, d: string, today: string): Range {
  const cap = (x: string) => (x > today ? today : x)
  if (p === 'day') {
    let pv = addDays(d, -1)
    while (!isWorkday(pv)) pv = addDays(pv, -1)
    return { from: d, to: d, pFrom: pv, pTo: pv, title: fmtLong(d), vs: fmt(pv, { weekday: 'long' }), chartFrom: addDays(d, -13), chartTo: d }
  }
  if (p === 'week') {
    const m = mondayOf(d)
    const e = addDays(m, 6)
    return { from: m, to: cap(e), pFrom: addDays(m, -7), pTo: addDays(m, -1), title: `${fmt(m, { day: 'numeric', month: 'short' })} – ${fmt(e, { day: 'numeric', month: 'short' })}`, vs: 'last week', chartFrom: m, chartTo: e }
  }
  const f = monthStart(d)
  const pf = monthStart(addDays(f, -1))
  return { from: f, to: cap(monthEnd(d)), pFrom: pf, pTo: addDays(f, -1), title: fmt(f, { month: 'long', year: 'numeric' }), vs: fmt(pf, { month: 'long' }), chartFrom: f, chartTo: monthEnd(d) }
}

/** The date to show after stepping one period back (-1) or forward (+1). */
export function shiftPeriod(p: Period, d: string, k: -1 | 1, today: string) {
  let x = d
  if (p === 'day') { x = addDays(x, k); while (!isWorkday(x) && x < today) x = addDays(x, k) }
  else if (p === 'week') x = addDays(mondayOf(x), 7 * k + 6)
  else x = k < 0 ? monthEnd(addDays(monthStart(x), -1)) : monthEnd(addDays(monthEnd(x), 1))
  return x > today ? today : x
}

export type PerId = Totals & { days: number }
export function aggregate(logs: OutreachLog[], from: string, to: string) {
  const ls = logs.filter((l) => l.log_date >= from && l.log_date <= to)
  const grouped = new Map<string, OutreachLog[]>()
  for (const l of ls) grouped.set(l.outreach_id, [...(grouped.get(l.outreach_id) ?? []), l])
  const per = new Map<string, PerId>()
  for (const [id, g] of grouped) per.set(id, { ...sumLogs(g), days: g.filter((l) => l.sent || l.messages).length })
  return { tot: sumLogs(ls), per }
}

export type Score = { score: number; acc: number; rep: number; pos: number; dAcc: number | null; tag: [string, 'success' | 'warn' | 'danger' | 'neutral'] }
/**
 * Potential score (0–100): accept rate 35 (full at 40%+), reply rate 25 (full at 30%+),
 * positive replies per 100 requests 20 (full at 3+), accept-rate trend vs the
 * previous period 10, logging consistency 10.
 */
export function scoreId(c: PerId | undefined, p: PerId | undefined, wd: number, min: number): Score | null {
  if (!c || c.sent < min) return null
  const acc = c.accepted / c.sent
  const rep = c.messages ? c.replies / c.messages : 0
  const pos = (c.positive / c.sent) * 100
  const pAcc = p && p.sent >= min / 2 ? p.accepted / p.sent : null
  const dAcc = pAcc == null ? null : acc - pAcc
  const growth = dAcc == null ? 0 : Math.max(-1, Math.min(1, dAcc / 0.1))
  const steady = Math.min(1, c.days / Math.max(1, wd))
  const score = Math.round(Math.min(1, acc / 0.4) * 35 + Math.min(1, rep / 0.3) * 25 + Math.min(1, pos / 3) * 20 + ((growth + 1) / 2) * 10 + steady * 10)
  let tag: Score['tag']
  if (dAcc != null && dAcc >= 0.03 && score >= 65) tag = ['Rising star', 'success']
  else if (score >= 70) tag = ['High potential', 'success']
  else if (dAcc != null && dAcc >= 0.03) tag = ['Growing', 'success']
  else if (dAcc != null && dAcc <= -0.03) tag = ['Slipping', 'danger']
  else if (score < 45) tag = ['Needs work', 'warn']
  else tag = ['Steady', 'neutral']
  return { score, acc, rep, pos, dAcc, tag }
}
