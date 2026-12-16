// First-week setup for a company's admins: each step ticks itself off from
// real data, and the card disappears once everything is done (or is hidden).
// Tags: UX-NEXT-ACTION FR-001
import 'server-only'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { HideChecklist } from './hide-checklist'

type Step = { done: boolean; title: string; detail: string; href: string; action: string }

export async function SetupChecklist({ organizationId, aiEnabled }: { organizationId: string; aiEnabled: boolean }) {
  const supabase = await createClient()
  const [profile, calendly, members, invites, tasks] = await Promise.all([
    supabase.from('company_profiles').select('knowledge, booking_url').eq('organization_id', organizationId).maybeSingle<{ knowledge: string; booking_url: string }>(),
    supabase.from('calendly_sync_state').select('organization_id').eq('organization_id', organizationId).maybeSingle(),
    supabase.from('memberships').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).eq('status', 'active'),
    supabase.from('invitations').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).is('accepted_at', null).is('revoked_at', null),
    supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId),
  ])
  const steps: Step[] = [
    {
      done: Boolean(profile.data?.knowledge.trim() && profile.data?.booking_url.trim()),
      title: 'Describe your company',
      detail: 'What you sell, your results and your booking link. Scout, Content and Audit write from this.',
      href: '/settings#company', action: 'Add details',
    },
    {
      done: Boolean(calendly.data),
      title: 'Connect Calendly',
      detail: 'Every booking shows up in Meetings, and you get an alert when someone books.',
      href: '/settings#calendly', action: 'Connect',
    },
    {
      done: (members.count ?? 0) + (invites.count ?? 0) > 1,
      title: 'Invite your team',
      detail: 'Add the people who will get tasks and send their daily updates.',
      href: '/team', action: 'Invite',
    },
    {
      done: (tasks.count ?? 0) > 0,
      title: 'Plan the first task',
      detail: 'Give someone a task for today; it shows on their My work page.',
      href: '/tasks/new', action: 'Create task',
    },
  ]
  const left = steps.filter((s) => !s.done).length
  if (left === 0) return null
  return (
    <HideChecklist organizationId={organizationId}>
      <section aria-labelledby="setup-h" className="card mb-6">
        <div className="mb-3 pr-16">
          <h2 id="setup-h" className="h2">Set up {steps.length - left === 0 ? 'your workspace' : 'the rest'}</h2>
          <p className="muted">{steps.length - left} of {steps.length} done</p>
        </div>
        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-canvas" aria-hidden="true">
          <div className="h-full rounded-full bg-brand" style={{ width: `${((steps.length - left) / steps.length) * 100}%` }} />
        </div>
        <ol className="divide-y divide-line">
          {steps.map((s) => (
            <li key={s.title} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-full border ${s.done ? 'border-brand bg-brand text-white' : 'border-line text-transparent'}`}>
                <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5 9-10" /></svg>
              </span>
              <div className="min-w-0 flex-1">
                <p className={`font-medium ${s.done ? 'text-ink-soft line-through decoration-ink-soft/40' : ''}`}>{s.title}<span className="sr-only">{s.done ? ' (done)' : ''}</span></p>
                {!s.done && <p className="muted">{s.detail}</p>}
              </div>
              {!s.done && <Link href={s.href} className="btn-secondary btn-sm shrink-0">{s.action}</Link>}
            </li>
          ))}
        </ol>
        {!aiEnabled && <p className="muted mt-4 border-t border-line pt-3">AI features switch on once Atmors approves your company. You can do all of the above in the meantime.</p>}
      </section>
    </HideChecklist>
  )
}
