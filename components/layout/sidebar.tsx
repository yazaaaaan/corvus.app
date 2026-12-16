// Navigation: a pine side panel with the company, grouped destinations,
// notifications and the account. One body, three sizes:
//  * laptops: fixed panel with labels (240px)
//  * tablets: fixed icon rail (64px), names as tooltips (md:max-lg: classes)
//  * phones: the same full panel as a drawer from a slim top bar
// Tags: UX-RESPONSIVE §8 IA
'use client'
import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { HoverLink as Link } from '@/components/ui/hover-link'
import { LogoMark } from '@/components/ui/icons'
import type { Role } from '@/lib/types'
import { NAV_GROUPS, NAV_ICON, NAV_ITEMS, NavIcon, isActivePath } from './app-nav'
import { OrgSwitcher } from './org-switcher'
import { RefreshButton } from './refresh-button'
import { SignOutButton } from './notification-popups'

type Props = {
  role: Role
  unread: number
  pendingReviews: number
  platformAdmin: boolean
  account: { name: string; role: Role }
  org: { current: string; options: { id: string; name: string }[] }
}

const RED = 'bg-[#e5484d] text-white'

function Item({ href, label, active, badge }: { href: string; label: string; active: boolean; badge?: React.ReactNode }) {
  return (
    <Link
      href={href}
      title={label}
      aria-current={active ? 'page' : undefined}
      className={`group relative flex min-h-11 items-center gap-3 rounded-lg px-3 text-[15px] font-medium md:min-h-[34px] md:px-2.5 md:text-[14px] md:max-lg:justify-center ${
        active ? 'bg-pine-active text-white' : 'text-pine-ink hover:bg-pine-hover hover:text-white'
      }`}
    >
      {active && <span aria-hidden="true" className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-mint" />}
      <NavIcon d={NAV_ICON[href]} className={`size-5 shrink-0 md:size-[19px] ${active ? 'text-mint' : ''}`} />
      <span className="truncate md:max-lg:sr-only">{label}</span>
      {badge}
    </Link>
  )
}

function Badge({ n, tone, label }: { n: number; tone: 'warn' | 'danger'; label: string }) {
  if (n <= 0) return null
  const color = tone === 'danger' ? RED : 'bg-mint text-pine'
  return (
    <span className={`ml-auto min-w-5 rounded-full px-1.5 text-center text-[11px] font-semibold leading-5 tabular-nums md:max-lg:absolute md:max-lg:top-0.5 md:max-lg:right-0.5 md:max-lg:min-w-4 md:max-lg:px-1 md:max-lg:text-[10px] md:max-lg:leading-4 ${color}`}>
      {n > 99 ? '99+' : n}<span className="sr-only"> {label}</span>
    </span>
  )
}

const iconBtn = 'inline-flex size-9 items-center justify-center rounded-lg text-pine-ink hover:bg-pine-hover hover:text-white md:size-8'

function SidebarBody({ role, unread, pendingReviews, platformAdmin, account, org, onClose }: Props & { onClose?: () => void }) {
  const path = usePathname()
  const items = NAV_ITEMS.filter((i) => i.roles.includes(role))
  const company = org.options.find((o) => o.id === org.current)?.name
  return (
    <>
      <div className="flex items-center gap-2.5 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 md:max-lg:justify-center md:max-lg:px-3">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-2.5 md:max-lg:flex-none" title="Corvus">
          <LogoMark className="size-8 text-mint" />
          <span className="min-w-0 leading-tight md:max-lg:hidden">
            <span className="block whitespace-nowrap text-[14px] font-semibold tracking-[-0.01em] text-white">Corvus</span>
            <span className="block truncate text-xs text-pine-ink">{company}</span>
          </span>
        </Link>
        {onClose ? (
          <button type="button" className={iconBtn} onClick={onClose} aria-label="Close menu">
            <NavIcon d="M6 6l12 12M18 6L6 18" className="size-5" />
          </button>
        ) : (
          <Link
            href="/notifications"
            title="Notifications"
            aria-current={path === '/notifications' ? 'page' : undefined}
            className={`relative hidden size-8 shrink-0 items-center justify-center rounded-lg lg:inline-flex ${path === '/notifications' ? 'bg-pine-active text-mint' : 'text-pine-ink hover:bg-pine-hover hover:text-white'}`}
          >
            <NavIcon d={NAV_ICON.bell} className="size-[18px]" />
            <span className="sr-only">Notifications</span>
            {unread > 0 && (
              <span className={`absolute -top-0.5 -right-0.5 min-w-4 rounded-full px-1 text-center text-[10px] font-semibold leading-4 tabular-nums ${RED}`}>
                {unread > 99 ? '99+' : unread}<span className="sr-only"> unread</span>
              </span>
            )}
          </Link>
        )}
      </div>
      {org.options.length > 1 && (
        <div className="mx-3 mb-2 md:max-lg:hidden">
          <OrgSwitcher current={org.current} options={org.options} tone="pine" />
        </div>
      )}

      <nav aria-label="Main" className="flex-1 px-3 pb-3 md:overflow-y-auto md:max-lg:px-2">
        {NAV_GROUPS.map((g) => {
          const list = items.filter((i) => i.group === g)
          if (!list.length) return null
          return (
            <div key={g} className="mt-3 first:mt-1 md:mt-2.5">
              <p className="mb-1 px-3 text-xs font-medium text-pine-muted md:mb-0.5 md:px-2.5 md:max-lg:hidden">{g}</p>
              <div aria-hidden="true" className="mx-3 mb-2 hidden h-px bg-pine-hover md:max-lg:block" />
              <ul className="space-y-0.5">
                {list.map((i) => (
                  <li key={i.href}>
                    <Item href={i.href} label={i.label} active={isActivePath(path, i.href)}
                      badge={i.href === '/approvals' ? <Badge n={pendingReviews} tone="warn" label="pending" /> : undefined} />
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </nav>

      <div className="space-y-0.5 border-t border-pine-hover px-3 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] md:max-lg:px-2">
        {/* Phones have the bell in the top bar; tablets list it here; laptops have it in the header. */}
        <div className="hidden md:max-lg:block">
          <Item href="/notifications" label="Notifications" active={path === '/notifications'} badge={<Badge n={unread} tone="danger" label="unread" />} />
        </div>
        <Item href="/settings" label="Settings" active={isActivePath(path, '/settings')} />
        {platformAdmin && <Item href="/platform" label="Platform" active={isActivePath(path, '/platform')} />}
        <div className="mt-1.5 flex items-center gap-2 rounded-lg px-2.5 py-1.5 md:max-lg:flex-col">
          <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-pine-active text-[13px] font-semibold text-white">
            {account.name.trim().charAt(0).toUpperCase() || '?'}
          </span>
          <span className="min-w-0 flex-1 md:max-lg:hidden">
            <span className="block truncate text-[13px] font-medium text-white">{account.name}</span>
            <span className="block text-xs capitalize text-pine-muted">{account.role}</span>
          </span>
          <RefreshButton className={iconBtn} />
          <SignOutButton className={iconBtn} iconOnly />
        </div>
      </div>
    </>
  )
}

/** Laptops and tablets: fixed on the left. */
export function Sidebar(props: Props) {
  return (
    <aside className="fixed inset-y-0 left-0 z-20 hidden w-16 flex-col bg-pine text-pine-ink md:flex lg:w-60 dark:border-r dark:border-line">
      <SidebarBody {...props} />
    </aside>
  )
}

/** Phones: slim top bar (menu, page name, bell) and the sidebar as a drawer. */
export function MobileTopBar(props: Props) {
  const path = usePathname()
  const drawer = useRef<HTMLDialogElement>(null)
  // Close the drawer after navigating.
  useEffect(() => { drawer.current?.close() }, [path])
  const page = [...NAV_ITEMS, { href: '/notifications', label: 'Notifications' }, { href: '/platform', label: 'Platform' }]
    .find((i) => isActivePath(path, i.href))?.label ?? 'Corvus'
  const close = () => drawer.current?.close()
  return (
    <>
      <header className="sticky top-0 z-10 border-b border-line/70 bg-surface/90 px-2 pt-[env(safe-area-inset-top)] backdrop-blur-xl backdrop-saturate-150 md:hidden">
        <div className="flex h-14 items-center gap-1">
          <button type="button" className="icon-btn relative size-11" aria-label="Open menu" aria-haspopup="dialog" onClick={() => drawer.current?.showModal()}>
            <NavIcon d={NAV_ICON.more} className="size-[22px]" />
            {props.pendingReviews > 0 && <span aria-hidden="true" className="absolute top-2.5 right-2.5 size-2 rounded-full bg-warn ring-2 ring-surface" />}
          </button>
          <p className="min-w-0 flex-1 truncate px-1 text-[17px] font-semibold tracking-[-0.01em]">{page}</p>
          <Link
            href="/notifications"
            aria-current={path === '/notifications' ? 'page' : undefined}
            className={`relative inline-flex size-11 items-center justify-center rounded-lg ${path === '/notifications' ? 'text-brand' : 'text-ink-soft hover:bg-canvas'}`}
          >
            <NavIcon d={NAV_ICON.bell} className="size-[22px]" />
            <span className="sr-only">Notifications</span>
            {props.unread > 0 && (
              <span className={`absolute top-1.5 right-1 min-w-[18px] rounded-full px-1 text-center text-[10px] font-semibold leading-[18px] ring-2 ring-surface tabular-nums ${RED}`}>
                {props.unread > 99 ? '99+' : props.unread}<span className="sr-only"> unread</span>
              </span>
            )}
          </Link>
        </div>
      </header>
      <dialog
        ref={drawer}
        aria-label="Menu"
        className="drawer"
        onClick={(e) => { if (e.target === e.currentTarget) close() }}
      >
        <div className="flex h-full flex-col overflow-y-auto overscroll-contain bg-pine text-pine-ink">
          <SidebarBody {...props} onClose={close} />
        </div>
      </dialog>
    </>
  )
}
