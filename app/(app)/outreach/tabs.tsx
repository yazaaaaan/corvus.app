'use client'
// Sub-navigation for the outreach tracker.  Tags: OUTREACH UX-RESPONSIVE
import { HoverLink as Link } from '@/components/ui/hover-link'
import { usePathname } from 'next/navigation'

const TABS = [
  { href: '/outreach', label: 'Home' },
  { href: '/outreach/log', label: 'Daily log' },
  { href: '/outreach/analysis', label: 'Analysis' },
  { href: '/outreach/ids', label: 'IDs' },
]

export function OutreachTabs() {
  const path = usePathname()
  return (
    <nav aria-label="Outreach tracker" className="-mx-1 flex gap-1 overflow-x-auto border-b border-line px-1">
      {TABS.map((t) => {
        const active = t.href === '/outreach' ? path === t.href : path.startsWith(t.href)
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium ${active ? 'border-brand text-brand' : 'border-transparent text-ink-soft hover:text-ink'}`}
          >
            {t.label}
          </Link>
        )
      })}
    </nav>
  )
}
