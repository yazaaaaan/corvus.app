'use client'
// Sub-navigation for Meetings.  Tags: MEETINGS UX-RESPONSIVE
import { HoverLink as Link } from '@/components/ui/hover-link'
import { usePathname, useSearchParams } from 'next/navigation'

export function MeetingsTabs({ today }: { today: string }) {
  const path = usePathname()
  const day = useSearchParams().get('date')
  const tabs = [
    { href: '/meetings', label: 'Month', active: path === '/meetings' && !day },
    { href: `/meetings?date=${today}`, label: 'Day', active: path === '/meetings' && !!day },
    { href: '/meetings/upcoming', label: 'Upcoming', active: path.startsWith('/meetings/upcoming') },
    { href: '/meetings/past', label: 'Past', active: path.startsWith('/meetings/past') },
  ]
  return (
    <nav aria-label="Meetings" className="-mx-1 flex gap-1 overflow-x-auto border-b border-line px-1">
      {tabs.map((t) => (
        <Link key={t.label} href={t.href} aria-current={t.active ? 'page' : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium ${t.active ? 'border-brand text-brand' : 'border-transparent text-ink-soft hover:text-ink'}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  )
}
