'use client'
// Sub-navigation for Yung (cold email) in Leads.  Tags: LEADS UX-RESPONSIVE
import { HoverLink as Link } from '@/components/ui/hover-link'
import { usePathname } from 'next/navigation'

const TABS = [
  { href: '/leads', label: 'Overview' },
  { href: '/leads/people', label: 'Leads' },
  { href: '/leads/approvals', label: 'Approvals' },
  { href: '/leads/conversations', label: 'Conversations' },
]

export function LeadsTabs() {
  const path = usePathname()
  return (
    <nav aria-label="Yung" className="-mx-1 flex gap-1 overflow-x-auto border-b border-line px-1">
      {TABS.map((t) => {
        const active = t.href === '/leads' ? path === t.href : path.startsWith(t.href)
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
