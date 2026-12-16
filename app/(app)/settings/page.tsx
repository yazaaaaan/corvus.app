// Organization (admin) + personal settings, including password sign-in.
// Tags: RPT-TZ §8 Settings §13 preferences SEC-AUTHN
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { PageHeader } from '@/components/ui/states'
import { CompanyProfileForm, OrgSettingsForm, ProfileForm } from './forms'
import { PasswordForm } from './password-form'
import { DesktopNotificationSetting } from '@/components/layout/notification-popups'
import { InstallApp } from '@/components/layout/install-app'
import { ThemeSwitcher } from '@/components/layout/theme'
import { PushDevices } from '@/components/layout/push-devices'
import { serverEnv } from '@/lib/server-env'
import { createClient } from '@/lib/supabase/server'
import { formatDate, formatDateTime } from '@/lib/dates'
import { LINK_LIMITS } from '@/lib/auth/access'
import { loadSyncKey } from '@/lib/leads/load'
import { YungSyncKey } from './yung-key'
import { loadCalendlyState } from '@/lib/meetings/load'
import { CalendlyConnect } from './calendly-connect'
import { AiSettings, type AiStatus } from './ai-settings'
import { Billing, type BillingStatus } from './billing'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Settings' }

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ welcome?: string; reset?: string; billing?: string }> }) {
  const ctx = await requireContext()
  const sp = await searchParams
  const prompt = sp.reset === '1' ? 'reset' : sp.welcome === '1' ? 'welcome' : null
  const zones = Intl.supportedValuesOf('timeZone')
  // Admins: recent sign-in-link attempts from emails that aren't on the team.
  // Platform admins only: refused sign-ins belong to no company.
  const platformAdmin = ctx.role === 'admin' && (await (await createClient()).rpc('is_platform_admin')).data === true
  const refused = platformAdmin
    ? ((await (await createClient()).rpc('recent_refused_sign_ins', { p_limit: 15 })).data as { email: string | null; outcome: string; attempts: number; last_at: string }[] | null) ?? []
    : []
  const syncKey = ctx.role === 'admin' ? await loadSyncKey(ctx.organization.id) : null
  const calendly = ctx.role === 'admin' ? await loadCalendlyState(ctx.organization.id) : null
  const aiStatus = ctx.role === 'admin'
    ? ((await (await createClient()).rpc('ai_status', { p_organization_id: ctx.organization.id })).data as AiStatus[] | null)?.[0] ?? null
    : null
  const billing = ctx.role === 'admin'
    ? ((await (await createClient()).rpc('billing_status', { p_organization_id: ctx.organization.id })).data as BillingStatus[] | null)?.[0] ?? null
    : null
  const now = new Date()
  const resetsOn = formatDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10))
  const company = ctx.role === 'admin'
    ? (await (await createClient()).from('company_profiles').select('tagline, knowledge, booking_url').eq('organization_id', ctx.organization.id)
        .maybeSingle<{ tagline: string; knowledge: string; booking_url: string }>()).data
    : null
  return (
    <>
      <PageHeader title="Settings">
        {platformAdmin && <Link href="/platform" className="btn-secondary btn-sm">Platform: all companies</Link>}
      </PageHeader>
      <div className="grid gap-6 lg:grid-cols-2">
        <section id="password" className={`card ${prompt ? 'border-brand ring-2 ring-brand/30' : ''}`} aria-labelledby="pw-h">
          <h2 id="pw-h" className="h2 mb-3">Password</h2>
          <PasswordForm email={ctx.email} prompt={prompt} />
        </section>
        <section className="card" aria-labelledby="pop-h">
          <h2 id="pop-h" className="h2 mb-3">Pop-up notifications</h2>
          <p className="muted mb-3">In-app pop-ups always appear while Corvus is open. Turn on pop-ups on each phone or computer you use to get alerts there even when the app is closed. Without them, you’ll get an email instead.</p>
          <DesktopNotificationSetting vapidKey={serverEnv().VAPID_PUBLIC_KEY ?? null} />
          <PushDevices vapidKey={serverEnv().VAPID_PUBLIC_KEY ?? null} />
        </section>
        <section className="card" aria-labelledby="look-h">
          <h2 id="look-h" className="h2 mb-1">Appearance</h2>
          <p className="muted mb-3">System follows your phone or computer’s dark mode.</p>
          <ThemeSwitcher />
        </section>
        <section id="install" className="card" aria-labelledby="install-h">
          <h2 id="install-h" className="h2 mb-3">Install the app</h2>
          <p className="muted mb-3">Open Corvus like an app: from your home screen on a phone, or in its own window on a computer.</p>
          <InstallApp />
        </section>
        <section className="card" aria-labelledby="me-h">
          <h2 id="me-h" className="h2 mb-3">Your profile</h2>
          <ProfileForm fullName={ctx.profile.full_name} email={ctx.email} notifyEmail={ctx.profile.notify_email} />
        </section>
        {ctx.role === 'admin' && (
          <section className="card" aria-labelledby="org-h">
            <h2 id="org-h" className="h2 mb-3">Organization</h2>
            <OrgSettingsForm name={ctx.organization.name} timezone={ctx.organization.timezone} zones={zones} />
          </section>
        )}
        {ctx.role === 'admin' && (
          <section id="company" className="card scroll-mt-24 lg:col-span-2" aria-labelledby="company-h">
            <h2 id="company-h" className="h2 mb-1">Company profile</h2>
            <p className="muted mb-3">What Scout, Content and Audit know about {ctx.organization.name}. Scout won&apos;t draft DMs until the details and booking link are filled in.</p>
            <CompanyProfileForm tagline={company?.tagline ?? ''} knowledge={company?.knowledge ?? ''} bookingUrl={company?.booking_url ?? ''} />
          </section>
        )}
        {billing && (
          <section id="billing" className="card scroll-mt-24 lg:col-span-2" aria-labelledby="billing-h">
            <h2 id="billing-h" className="h2 mb-3">Billing</h2>
            <Billing status={billing} enabled={ctx.organization.ai_enabled} justPaid={sp.billing === 'done'}
              trialEnds={billing.trial_ends_at ? formatDate(billing.trial_ends_at.slice(0, 10)) : null}
              nextBilling={billing.next_billing_at ? formatDate(billing.next_billing_at.slice(0, 10)) : null} />
          </section>
        )}
        {aiStatus && (
          <section id="ai" className="card scroll-mt-24" aria-labelledby="ai-h">
            <h2 id="ai-h" className="h2 mb-3">AI</h2>
            <AiSettings status={aiStatus} resetsOn={resetsOn} />
          </section>
        )}
        {ctx.role === 'admin' && (
          <section id="calendly" className="card scroll-mt-24" aria-labelledby="calendly-h">
            <h2 id="calendly-h" className="h2 mb-1">Calendly</h2>
            <p className="muted mb-3">Bookings on your Calendly appear in Meetings automatically (any Calendly plan). Yung&apos;s are tagged “Booked by Yung”.</p>
            <CalendlyConnect connected={calendly ? {
              account: calendly.account_name,
              hint: calendly.token_hint,
              serverToken: calendly.uses_server_token,
              lastSynced: calendly.last_synced_at ? formatDateTime(calendly.last_synced_at, ctx.organization.timezone) : null,
              error: calendly.last_error,
            } : null} />
          </section>
        )}
        {ctx.role === 'admin' && (syncKey || platformAdmin) && (
          <section id="yung" className="card scroll-mt-24" aria-labelledby="yung-h">
            <h2 id="yung-h" className="h2 mb-1">Yung</h2>
            <p className="muted mb-3">Yung, the cold-email agent, runs on the founder&apos;s laptop. A sync script there sends its leads to the Leads page and picks up your approvals. It signs in with this key.</p>
            <YungSyncKey active={syncKey ? {
              hint: syncKey.key_hint,
              created: formatDateTime(syncKey.created_at, ctx.organization.timezone),
              lastUsed: syncKey.last_used_at ? formatDateTime(syncKey.last_used_at, ctx.organization.timezone) : null,
            } : null} />
          </section>
        )}
        {platformAdmin && (
          <section id="security" className="card scroll-mt-24" aria-labelledby="sec-h">
            <h2 id="sec-h" className="h2 mb-1">Sign-in security</h2>
            <p className="muted mb-3">
              Emails that asked for a sign-in link but aren’t on the team (last 7 days). A network is locked out for an hour after {LINK_LIMITS.unknownEmailsPerNetwork} unknown
              emails, and you’re alerted if many are tried at once.
            </p>
            {refused.length === 0 ? (
              <p className="text-sm text-ink-soft">No refused attempts.</p>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line text-sm">
                {refused.map((r) => (
                  <li key={`${r.email}-${r.last_at}`} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0 truncate font-medium">{r.email ?? 'Unknown'}</span>
                    <span className="shrink-0 text-xs text-ink-soft">
                      {r.attempts} {r.attempts === 1 ? 'try' : 'tries'}{r.outcome === 'blocked' ? ' · blocked' : ''} · {formatDateTime(r.last_at, ctx.organization.timezone)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </>
  )
}
