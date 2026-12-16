// Meetings: every booking on the organization's Calendly, fetched
// automatically (every Calendly plan). Yung's bookings are tagged.
// Admins and reviewers only: names, emails and answers are confidential.
// Tags: MEETINGS SEC-PII
import { Suspense } from 'react'
import Link from 'next/link'
import { requireContext } from '@/lib/auth/context'
import { loadCalendlyState } from '@/lib/meetings/load'
import { ago } from '@/lib/leads/metrics'
import { dateInZone } from '@/lib/dates'
import { Notice, PageHeader } from '@/components/ui/states'
import { MeetingsTabs } from './tabs'
import { AutoSync, SyncNowButton } from './controls'

export default async function MeetingsLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireContext(['admin', 'reviewer'])
  const state = await loadCalendlyState(ctx.organization.id)
  return (
    <>
      <PageHeader title="Meetings" description="Every booking on your Calendly, fetched automatically. Yung's are tagged “Booked by Yung”.">
        {state && <SyncNowButton />}
      </PageHeader>
      {!state ? (
        <div className="mb-4">
          <Notice tone="warn">
            Calendly isn&apos;t connected yet.{' '}
            {ctx.role === 'admin' ? <Link className="link" href="/settings#calendly">Set it up in Settings → Calendly</Link> : 'An admin connects it in Settings → Calendly.'}
          </Notice>
        </div>
      ) : (
        <p className={`mb-4 text-sm ${state.last_error ? 'text-danger' : 'text-ink-soft'}`} role="status">
          {state.last_error ? `Last sync failed: ${state.last_error}` : `Synced with Calendly${state.account_name ? ` (${state.account_name})` : ''} ${ago(state.last_synced_at) ?? 'not yet'}.`}
        </p>
      )}
      {/* The page shows at once; if the last sync is over 2 minutes old, new
          bookings are fetched in the background and appear when they arrive. */}
      {state && <AutoSync />}
      <Suspense fallback={null}><MeetingsTabs today={dateInZone(ctx.organization.timezone)} /></Suspense>
      <div className="mt-5">{children}</div>
    </>
  )
}
