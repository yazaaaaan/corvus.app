// Calendar picker that jumps straight to any day's report (instead of tapping
// "Prev" repeatedly). Native date input = the phone's own calendar.
// Tags: FR-011 UX-RESPONSIVE
'use client'
import { useRouter } from 'next/navigation'
import { IconCalendar } from '@/components/ui/icons'
import { showNavProgress } from '@/lib/client/nav'

export function ReportDateJump({ value, max }: { value?: string; max: string }) {
  const router = useRouter()
  return (
    <label className="relative inline-flex items-center">
      <IconCalendar className="pointer-events-none absolute left-3 size-4 text-ink-soft" />
      <span className="sr-only">Go to report for date</span>
      <input
        type="date"
        className="input w-auto pl-9"
        defaultValue={value}
        max={max}
        onChange={(e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { showNavProgress(); router.push(`/reports/${e.target.value}`) } }}
      />
    </label>
  )
}
