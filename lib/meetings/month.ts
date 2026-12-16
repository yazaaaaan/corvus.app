// Month calendar maths (pure, server- and client-safe). Weeks start on Monday.
// Dates are plain 'YYYY-MM-DD' calendar days in the org's time zone.  Tags: MEETINGS
import { addDays } from '@/lib/dates'

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

/** 'YYYY-MM' → 'YYYY-MM' n months later (n may be negative). */
export function addMonths(month: string, n: number) {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const i = y * 12 + (m - 1) + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

/** 0 = Monday … 6 = Sunday. */
const weekday = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7

/** The month's grid: whole weeks (Monday–Sunday) covering every day of the month. */
export function monthGrid(month: string): string[][] {
  const first = `${month}-01`
  const next = `${addMonths(month, 1)}-01`
  let day = addDays(first, -weekday(first))
  const weeks: string[][] = []
  while (day < next) {
    const week: string[] = []
    for (let i = 0; i < 7; i++) { week.push(day); day = addDays(day, 1) }
    weeks.push(week)
  }
  return weeks
}

export const monthTitle = (month: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}-01T00:00:00Z`))

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
