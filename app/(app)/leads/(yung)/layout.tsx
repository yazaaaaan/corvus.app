// Yung's part of Leads: what the cold-email agent on the founder's laptop
// found, drafted and heard back, with its sync status. Admins approve drafts.
// Tags: LEADS
import { redirect } from 'next/navigation'
import { requireContext } from '@/lib/auth/context'
import { loadSyncState } from '@/lib/leads/load'
import { LeadsTabs } from './tabs'
import { SyncBanner } from '../ui'
import { YungSyncNow } from './sync-now'

export default async function YungLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireContext(['admin', 'reviewer'])
  const state = await loadSyncState(ctx.organization.id)
  // No Yung for this company: Leads is Scout.
  if (!state) redirect('/leads/linkedin')
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1"><SyncBanner state={state} now={Date.now()} /></div>
        {state && <YungSyncNow lastPushAt={state.last_push_at} />}
      </div>
      <LeadsTabs />
      <div className="mt-5">{children}</div>
    </>
  )
}
