// Meetings: the month calendar (default, or ?month=YYYY-MM), or one day in
// full (?date=YYYY-MM-DD, which Leads links to).  Tags: MEETINGS
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { dateInZone } from '@/lib/dates'
import { MONTH_RE } from '@/lib/meetings/month'
import { isoDate } from '@/lib/validation/schemas'
import { DayView } from './day-view'
import { MonthView } from './month-view'

export const metadata: Metadata = { title: 'Meetings' }

export default async function MeetingsPage({ searchParams }: { searchParams: Promise<{ date?: string; month?: string }> }) {
  const ctx = await requireContext(['admin', 'reviewer'])
  const tz = ctx.organization.timezone
  const { date, month } = await searchParams
  if (date && isoDate.safeParse(date).success) return <DayView orgId={ctx.organization.id} tz={tz} date={date} />
  const m = month && MONTH_RE.test(month) ? month : dateInZone(tz).slice(0, 7)
  return <MonthView orgId={ctx.organization.id} tz={tz} month={m} />
}
