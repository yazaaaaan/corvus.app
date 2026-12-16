// Corvus home: what to do next, and the loop at a glance (Brain → Content →
// Leads). Counts only; each card opens its section.  Tags: UX-NEXT-ACTION
import type { Metadata } from 'next'
import Link from 'next/link'
import { requireContext } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { SetupChecklist } from '@/components/onboarding/setup-checklist'

export const metadata: Metadata = { title: 'Home' }

export default async function HomePage() {
  const ctx = await requireContext()
  const supabase = await createClient()
  const org = ctx.organization.id
  const admin = ctx.role === 'admin'
  const head = { count: 'exact' as const, head: true }
  const [brain, ideas, review, scheduled, leads] = await Promise.all([
    supabase.from('brain_entries').select('id', head).eq('organization_id', org).eq('user_id', ctx.userId),
    supabase.from('content_posts').select('id', head).eq('organization_id', org).in('stage', ['idea', 'writing', 'design']),
    supabase.from('content_posts').select('id', head).eq('organization_id', org).eq('stage', 'review'),
    supabase.from('content_posts').select('id', head).eq('organization_id', org).eq('stage', 'scheduled'),
    supabase.from('linkedin_leads').select('id', head).eq('organization_id', org),
  ])
  const first = ctx.profile.full_name?.split(' ')[0]
  const cards = [
    { href: '/brain', k: 'Brain', n: brain.count ?? 0, label: 'answers in your story bank', show: true },
    { href: '/content', k: 'In progress', n: ideas.count ?? 0, label: 'ideas and drafts', show: admin },
    { href: '/content', k: 'To approve', n: review.count ?? 0, label: 'posts waiting for review', show: admin },
    { href: '/content', k: 'Scheduled', n: scheduled.count ?? 0, label: 'posts ready to go out', show: admin },
    { href: '/leads', k: 'Leads', n: leads.count ?? 0, label: 'from Scout and Yung', show: ctx.role !== 'member' },
  ].filter((c) => c.show)

  return (
    <main id="main">
      <div className="mb-6">
        <p className="font-mono text-xs uppercase tracking-[0.12em] text-ink-soft">{ctx.organization.name}</p>
        <h1 className="h1 mt-1">{first ? `Good to see you, ${first}.` : 'Welcome to Corvus.'}</h1>
      </div>
      {admin && <SetupChecklist organizationId={org} aiEnabled={ctx.organization.ai_enabled} />}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => (
          <li key={c.k}>
            <Link href={c.href} className="card home-card group block !p-5">
              <p className="font-mono text-xs uppercase tracking-[0.12em] text-brand">{c.k}</p>
              <p className="mt-2 font-[family-name:var(--font-display)] text-5xl leading-none tabular-nums">{c.n}</p>
              <p className="muted mt-2 text-sm">{c.label} <span aria-hidden="true" className="inline-block transition-transform group-hover:translate-x-1">→</span></p>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  )
}
