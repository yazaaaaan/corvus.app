// Primary navigation: grouped by what the work is for. Items shown per role
// (convenience only — every page and API re-checks access server-side).
// Rendered by the Sidebar (fixed on laptops/tablets, a drawer on phones).
// Tags: UX-RESPONSIVE §8 IA
import type { Role } from '@/lib/types'

export type NavGroup = 'Work' | 'Growth' | 'Team' | 'Account'

export const NAV_ITEMS: { href: string; label: string; short?: string; group: NavGroup; roles: Role[] }[] = [
  { href: '/dashboard', label: 'Dashboard', group: 'Work', roles: ['admin', 'reviewer'] },
  { href: '/my-work', label: 'My work', group: 'Work', roles: ['admin', 'reviewer', 'member'] },
  { href: '/tasks', label: 'Tasks', group: 'Work', roles: ['admin', 'reviewer'] },
  { href: '/approvals', label: 'Approvals', group: 'Work', roles: ['admin', 'reviewer'] },
  { href: '/reports', label: 'Reports', group: 'Work', roles: ['admin', 'reviewer'] },
  { href: '/brain', label: 'Brain', group: 'Growth', roles: ['admin', 'reviewer', 'member'] },
  { href: '/leads', label: 'Leads', group: 'Growth', roles: ['admin', 'reviewer'] },
  { href: '/outreach', label: 'Outreach tracker', short: 'Outreach', group: 'Growth', roles: ['admin', 'reviewer', 'member'] },
  { href: '/meetings', label: 'Meetings', group: 'Growth', roles: ['admin', 'reviewer'] },
  { href: '/content', label: 'Content', group: 'Growth', roles: ['admin'] },
  { href: '/audit', label: 'Audit', group: 'Growth', roles: ['admin', 'reviewer'] },
  { href: '/team', label: 'Team', group: 'Team', roles: ['admin', 'reviewer', 'member'] },
  { href: '/docs', label: 'Docs', group: 'Team', roles: ['admin', 'reviewer', 'member'] },
  { href: '/help', label: 'Help', group: 'Team', roles: ['admin', 'reviewer', 'member'] },
  { href: '/settings', label: 'Settings', group: 'Account', roles: ['admin', 'reviewer', 'member'] },
]

export const NAV_GROUPS: NavGroup[] = ['Work', 'Growth', 'Team']

/** 24×24 stroke paths for each destination (Sidebar and the phone top bar). */
export const NAV_ICON: Record<string, string> = {
  '/dashboard': 'M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  '/my-work': 'M9 11l3 3 8-8M20 12v7a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1h11',
  '/tasks': 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  '/outreach': 'M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z',
  '/leads': 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM19 8v6M22 11h-6',
  '/meetings': 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z',
  '/content': 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01',
  '/brain': 'M9.5 3a3.5 3.5 0 00-3.4 4.3A3.5 3.5 0 004 13a3.5 3.5 0 003 5.2A3 3 0 0012 20V4.5A3 3 0 009.5 3zM14.5 3a3.5 3.5 0 013.4 4.3A3.5 3.5 0 0120 13a3.5 3.5 0 01-3 5.2A3 3 0 0112 20',
  '/audit': 'M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.35-4.35M8 11l2 2 4-4',
  '/approvals': 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3zM9 12l2 2 4-4',
  '/help': 'M12 21a9 9 0 100-18 9 9 0 000 18zM9.1 9a3 3 0 015.8 1c0 2-3 3-3 3M12 17h.01',
  '/reports': 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  '/docs': 'M14 3H6a1 1 0 00-1 1v16a1 1 0 001 1h12a1 1 0 001-1V8l-5-5zM14 3v5h5M9 13h6M9 17h6',
  '/team': 'M16 19v-1a4 4 0 00-4-4H6a4 4 0 00-4 4v1M9 10a3 3 0 100-6 3 3 0 000 6zM22 19v-1a4 4 0 00-3-3.9M16 4.1a3 3 0 010 5.8',
  '/settings': 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-2.9 1.2V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-2.9-1.2l-.1.1a2 2 0 11-2.8-2.8l.1-.1A1.7 1.7 0 003 15H3a2 2 0 110-4h.1a1.7 1.7 0 001.2-2.9l-.1-.1a2 2 0 112.8-2.8l.1.1A1.7 1.7 0 009 3.1V3a2 2 0 114 0v.1a1.7 1.7 0 002.9 1.2l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 001.2 2.9H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  '/platform': 'M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6',
  '/notifications': 'M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0',
  more: 'M4 6h16M4 12h16M4 18h16',
  bell: 'M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0',
}

export function NavIcon({ d, className = 'size-[22px]' }: { d: string | undefined; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}

export const isActivePath = (path: string, href: string) => path === href || path.startsWith(`${href}/`)
