// Timezone-correct helpers. Storage is UTC; display + "business day" use the
// organization's configured timezone (PRD §11 Data integrity, §14.3).
// Tags: FR-011 RPT-TZ

/** YYYY-MM-DD for `at` in the given IANA timezone. */
export function dateInZone(timeZone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function formatDateTime(value: string | null | undefined, timeZone: string): string {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value))
}

export function formatDate(isoDate: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
    .format(new Date(`${isoDate}T00:00:00Z`))
}

/**
 * Convert a wall-clock "YYYY-MM-DDTHH:mm" in `timeZone` to a UTC ISO string.
 * Used by the task form so deadlines mean the org's local time, not the browser's.
 */
export function zonedLocalToUtc(local: string, timeZone: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)
  if (!m) throw new Error('Invalid local datetime')
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number]
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  // Offset of the zone at that instant; iterate twice to settle DST edges.
  let ts = guess
  for (let i = 0; i < 2; i++) ts = guess - zoneOffsetMs(timeZone, new Date(ts))
  return new Date(ts).toISOString()
}

/** Inverse of zonedLocalToUtc, for pre-filling <input type="datetime-local">. */
export function utcToZonedLocal(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso))
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}

function zoneOffsetMs(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return asUtc - Math.floor(at.getTime() / 1000) * 1000
}

export function isOverdue(task: { due_at: string | null; status: string }, now: Date = new Date()) {
  return !!task.due_at && new Date(task.due_at) < now && !['approved', 'cancelled', 'submitted'].includes(task.status)
}
