// Frame for public pages (pricing and policies): a slim pine header with the
// way in, the page, and a footer with every policy and the contact address.
// Tags: UX-RESPONSIVE
import Link from 'next/link'
import { LogoMark } from '@/components/ui/icons'

export const CONTACT_EMAIL = 'yazankhan@atmors.com'

export function PublicShell({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="bg-pine text-pine-ink">
        <div className="mx-auto flex max-w-5xl items-center gap-4 px-4 py-3 sm:px-6">
          <Link href="/pricing" className="flex items-center gap-2.5">
            <LogoMark className="size-7 text-mint" />
            <span className="text-[15px] font-semibold text-white">Corvus</span>
          </Link>
          <nav aria-label="Site" className="ml-auto flex items-center gap-1 text-sm">
            <Link href="/pricing" className="hidden rounded-lg px-3 py-2 hover:bg-pine-hover hover:text-white sm:inline-block">Pricing</Link>
            <Link href="/login" className="rounded-lg px-3 py-2 hover:bg-pine-hover hover:text-white">Sign in</Link>
            <Link href="/signup" className="rounded-lg bg-mint px-3 py-2 font-medium text-pine hover:bg-white">Start free trial</Link>
          </nav>
        </div>
      </header>
      <main id="main" className={`mx-auto w-full flex-1 px-4 py-10 sm:px-6 md:py-14 ${wide ? 'max-w-5xl' : 'max-w-2xl'}`}>{children}</main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-5xl flex-wrap gap-x-5 gap-y-2 px-4 py-6 text-sm text-ink-soft sm:px-6">
          <Link href="/pricing" className="hover:text-ink">Pricing</Link>
          <Link href="/terms" className="hover:text-ink">Terms</Link>
          <Link href="/privacy" className="hover:text-ink">Privacy</Link>
          <Link href="/refunds" className="hover:text-ink">Refunds and cancellation</Link>
          <a href={`mailto:${CONTACT_EMAIL}`} className="hover:text-ink">{CONTACT_EMAIL}</a>
          <span className="ml-auto">Corvus, by Atmors</span>
        </div>
      </footer>
    </div>
  )
}

/** Plain-language policy page body. */
export function Policy({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <article className="space-y-4 text-[15px] leading-relaxed [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1">
      <h1 className="h1">{title}</h1>
      <p className="muted">Last updated {updated}</p>
      {children}
    </article>
  )
}
