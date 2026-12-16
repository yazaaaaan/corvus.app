// Authenticated shell. Every page beneath re-resolves context server-side.
// Tags: FR-001 FR-009 UX-RESPONSIVE
import { Suspense } from 'react'
import Link from 'next/link'
import { NavProgress } from '@/components/layout/nav-progress'
import { requireContext, canReview } from '@/lib/auth/context'
import { createClient } from '@/lib/supabase/server'
import { MobileTopBar, Sidebar } from '@/components/layout/sidebar'
import { RealtimeRefresh } from '@/components/layout/realtime-refresh'
import { NotificationPopups } from '@/components/layout/notification-popups'
import { serverEnv } from '@/lib/server-env'
import { ThemeSync } from '@/components/layout/theme'
import { EnterToSubmit } from '@/components/layout/enter-to-submit'
import { InstallBanner } from '@/components/layout/install-app'
import { Notice } from '@/components/ui/states'

export const dynamic = 'force-dynamic'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireContext()
  const supabase = await createClient()
  // Pending-review badge matches the approval queue: admins count their own work too.
  const pendingQuery = () => {
    const q = supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('organization_id', ctx.organization.id).eq('status', 'submitted')
    return ctx.role === 'admin' ? q : q.neq('assignee_id', ctx.userId)
  }
  const [unread, pending, platformAdmin] = await Promise.all([
    supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('recipient_id', ctx.userId).is('read_at', null),
    canReview(ctx.role) ? pendingQuery() : Promise.resolve({ count: 0 }),
    ctx.role === 'admin' ? supabase.rpc('is_platform_admin') : Promise.resolve({ data: false }),
  ])

  const name = ctx.profile.full_name || ctx.email
  const trialEnd = ctx.organization.plan === 'trial' && ctx.organization.trial_ends_at ? new Date(ctx.organization.trial_ends_at).getTime() : null
  const trial = {
    lapsed: ctx.organization.plan === 'lapsed' || (trialEnd !== null && trialEnd <= Date.now()),
    daysLeft: trialEnd !== null ? Math.max(0, Math.ceil((trialEnd - Date.now()) / 86400_000)) : null,
  }
  const orgs = { current: ctx.organization.id, options: ctx.memberships.map((m) => ({ id: m.organization_id, name: m.organization.name })) }
  return (
    <div className="min-h-dvh">
      <Sidebar role={ctx.role} unread={unread.count ?? 0} pendingReviews={pending.count ?? 0} platformAdmin={platformAdmin.data === true}
        account={{ name, role: ctx.role }} org={orgs} />
      <div className="md:pl-16 lg:pl-60">
        <MobileTopBar role={ctx.role} unread={unread.count ?? 0} pendingReviews={pending.count ?? 0} platformAdmin={platformAdmin.data === true}
          account={{ name, role: ctx.role }} org={orgs} />
        <div className="mx-auto max-w-6xl px-4 pt-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))] sm:px-6 md:px-8 md:pt-8 md:pb-16">
          <InstallBanner />
          {trial.lapsed ? (
            <div className="mb-4">
              <Notice tone="warn">Your free trial has ended. Your work is safe; {ctx.role === 'admin' ? <><Link className="link" href="/settings#billing">choose a plan</Link> to switch AI and invites back on.</> : 'ask your admin to choose a plan to switch AI and invites back on.'}</Notice>
            </div>
          ) : trial.daysLeft !== null && trial.daysLeft <= 5 && ctx.role === 'admin' && (
            <div className="mb-4">
              <Notice tone="info">{trial.daysLeft <= 1 ? 'Your free trial ends today.' : `Your free trial ends in ${trial.daysLeft} days.`} <Link className="link" href="/settings#billing">Choose a plan</Link> to keep going; you&apos;re only charged when it ends.</Notice>
            </div>
          )}
          {!trial.lapsed && !ctx.organization.ai_enabled && ctx.role !== 'member' && (
            <div className="mb-4">
              <Notice tone="info">Welcome to Corvus. Tasks, reports, meetings and your team work now. AI features (Scout, Content, Audit) switch on once Atmors approves your company.</Notice>
            </div>
          )}
          <main id="main">{children}</main>
        </div>
      </div>
      <Suspense fallback={null}><NavProgress /></Suspense>
      <RealtimeRefresh organizationId={ctx.organization.id} userId={ctx.userId} />
      <ThemeSync />
      <EnterToSubmit />
      <NotificationPopups vapidKey={serverEnv().VAPID_PUBLIC_KEY ?? null} />
    </div>
  )
}
