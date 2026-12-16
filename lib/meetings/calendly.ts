// Calendly → OPS meetings. Pure mapping (unit-tested) plus the API calls.
// Uses a personal access token (works on every Calendly plan, Free included):
// read-only GETs of the user, their scheduled events and each event's invitees.
// Tags: MEETINGS SEC-SECRETS
export type CalendlyEvent = {
  uri: string
  name?: string
  status?: string // 'active' | 'canceled'
  start_time: string
  end_time?: string
  updated_at?: string
  location?: { type?: string; location?: string; join_url?: string } | null
}
export type CalendlyInvitee = {
  uri: string
  name?: string
  email?: string
  status?: string // 'active' | 'canceled'
  questions_and_answers?: { question?: string; answer?: string }[] | null
  tracking?: { utm_source?: string | null } | null
  rescheduled?: boolean
  cancellation?: { reason?: string | null } | null
  created_at?: string
  updated_at?: string
}
export type MeetingRow = {
  invitee_uri: string; event_uri: string; event_name: string; start_at: string; end_at: string | null; join_url: string
  name: string; email: string; answers: { question: string; answer: string }[]; utm_source: string
  status: 'booked' | 'cancelled'; rescheduled: boolean; cancel_reason: string; booked_at: string | null; updated_at: string | null
}

const httpUrl = (v: unknown) => (typeof v === 'string' && /^https?:\/\/\S+$/i.test(v) ? v : '')

/** One row per invitee of an event. */
export function toRows(event: CalendlyEvent, invitees: CalendlyInvitee[]): MeetingRow[] {
  const join = httpUrl(event.location?.join_url) || httpUrl(event.location?.location)
  return invitees.map((i) => ({
    invitee_uri: i.uri,
    event_uri: event.uri,
    event_name: event.name ?? '',
    start_at: event.start_time,
    end_at: event.end_time ?? null,
    join_url: join,
    name: i.name ?? '',
    email: (i.email ?? '').toLowerCase(),
    answers: (i.questions_and_answers ?? []).map((q) => ({ question: q.question ?? '', answer: q.answer ?? '' })),
    utm_source: (i.tracking?.utm_source ?? '').toLowerCase(),
    status: event.status === 'canceled' || i.status === 'canceled' ? 'cancelled' : 'booked',
    rescheduled: Boolean(i.rescheduled),
    cancel_reason: i.cancellation?.reason ?? '',
    booked_at: i.created_at ?? null,
    updated_at: event.updated_at ?? i.updated_at ?? null,
  }))
}

/** Events that need their invitees (re)fetched: new, or changed since we stored them. */
export function eventsToRefresh(events: CalendlyEvent[], stored: Map<string, string | null>) {
  return events.filter((e) => {
    if (!stored.has(e.uri)) return true
    const was = stored.get(e.uri)
    return !was || !e.updated_at || new Date(e.updated_at).getTime() > new Date(was).getTime()
  })
}

/** Booked by Yung: the tracked link (utm_source=yung) or an email Yung found. */
export const bookedByYung = (m: { utm_source: string; invitee_email: string }, yungEmails: Set<string>) =>
  m.utm_source === 'yung' || (m.invitee_email !== '' && yungEmails.has(m.invitee_email.toLowerCase()))

// --------------------------------------------------------------- API calls --
const API = 'https://api.calendly.com'

export class CalendlyError extends Error {}

async function get<T>(url: string, token: string): Promise<T> {
  if (!url.startsWith(`${API}/`)) throw new CalendlyError('Unexpected Calendly URL')
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000), cache: 'no-store' })
  if (res.status === 401 || res.status === 403) throw new CalendlyError('Calendly refused the token. Create a new personal access token in Calendly and paste it in Settings → Calendly.')
  if (res.status === 429) throw new CalendlyError('Calendly rate limit reached; will retry on the next sync.')
  if (!res.ok) throw new CalendlyError(`Calendly returned HTTP ${res.status}.`)
  return (await res.json()) as T
}

type Page<T> = { collection: T[]; pagination?: { next_page?: string | null } }

async function all<T>(first: string, token: string, maxPages = 20): Promise<T[]> {
  const out: T[] = []
  let url: string | null | undefined = first
  for (let i = 0; url && i < maxPages; i++) {
    const page: Page<T> = await get<Page<T>>(url, token)
    out.push(...page.collection)
    url = page.pagination?.next_page
  }
  return out
}

/** Fetch events in [now - 30 days, now + 180 days]; invitees only for events that changed. */
export async function fetchCalendly(token: string, stored: Map<string, string | null>, now = Date.now(), opts: { accountOnly?: boolean } = {}) {
  const me = await get<{ resource: { uri: string; name?: string } }>(`${API}/users/me`, token)
  if (opts.accountOnly) return { accountName: me.resource.name ?? '', rows: [] as MeetingRow[], events: 0, refreshed: 0 }
  const q = new URLSearchParams({
    user: me.resource.uri,
    min_start_time: new Date(now - 30 * 86400_000).toISOString(),
    max_start_time: new Date(now + 180 * 86400_000).toISOString(),
    count: '100',
    sort: 'start_time:asc',
  })
  const events = await all<CalendlyEvent>(`${API}/scheduled_events?${q}`, token)
  const todo = eventsToRefresh(events, stored)
  const rows: MeetingRow[] = []
  // A few at a time, to stay well inside Calendly's rate limits.
  for (let i = 0; i < todo.length; i += 5) {
    const batch = todo.slice(i, i + 5)
    const lists = await Promise.all(batch.map((e) => all<CalendlyInvitee>(`${e.uri}/invitees?count=100`, token, 5)))
    batch.forEach((e, k) => rows.push(...toRows(e, lists[k]!)))
  }
  return { accountName: me.resource.name ?? '', rows, events: events.length, refreshed: todo.length }
}
