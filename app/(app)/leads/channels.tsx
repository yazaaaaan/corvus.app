'use client'
// The two Leads channels as big buttons: Yung (cold email) and Scout
// (LinkedIn). Counts are "waiting on you"; colour is never the only signal.
// Tags: LEADS UX-RESPONSIVE UX-A11Y
import { HoverLink as Link } from '@/components/ui/hover-link'
import { usePathname } from 'next/navigation'

export function ChannelSwitch({ yung, scout }: { yung: number; scout: number }) {
  const onScout = usePathname().startsWith('/leads/linkedin')
  const items = [
    { href: '/leads', name: 'Yung', what: 'Cold email', icon: '✉', waiting: yung, active: !onScout },
    { href: '/leads/linkedin', name: 'Scout', what: 'LinkedIn', icon: 'in', waiting: scout, active: onScout },
  ]
  return (
    <nav aria-label="Lead channels" className="grid grid-cols-2 gap-2 sm:max-w-xl sm:gap-3">
      {items.map((c) => (
        <Link
          key={c.name}
          href={c.href}
          aria-current={c.active ? 'page' : undefined}
          className={`flex items-center gap-3 rounded-xl border p-3 transition-colors ${c.active ? 'border-brand bg-brand/10' : 'border-line bg-surface hover:bg-canvas'}`}
        >
          <span aria-hidden="true" className={`grid size-9 shrink-0 place-items-center rounded-lg text-sm font-bold ${c.active ? 'bg-brand text-white' : 'bg-canvas text-ink-soft'}`}>{c.icon}</span>
          <span className="min-w-0">
            <span className={`block font-semibold ${c.active ? 'text-brand' : 'text-ink'}`}>{c.name}</span>
            <span className="block truncate text-xs text-ink-soft">
              {c.what}{c.waiting > 0 ? <> · <span className="font-medium text-warn">{c.waiting} to do</span></> : ''}
            </span>
          </span>
        </Link>
      ))}
    </nav>
  )
}
