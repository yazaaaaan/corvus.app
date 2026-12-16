// IDs: every LinkedIn outreach ID by status. Admins add, edit, pause, ban,
// retire and reactivate; everyone else views.  Tags: OUTREACH
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { loadIds } from '@/lib/outreach/load'
import { EmptyState } from '@/components/ui/states'
import { Chip } from '../ui'
import { IdManager } from '../controls'

export const metadata: Metadata = { title: 'IDs · Outreach tracker' }

const GROUPS = { live: 'Live', restricted: 'Restricted', logged_out: 'Not logged in', gone: 'Banned & retired', all: 'All' } as const
type Group = keyof typeof GROUPS

export default async function OutreachIdsPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const ctx = await requireContext()
  const isAdmin = ctx.role === 'admin'
  const f = (await searchParams).f
  const group: Group = f && f in GROUPS ? (f as Group) : 'live'
  const ids = await loadIds(ctx.organization.id)
  const groups: Record<Group, typeof ids> = {
    live: ids.filter((i) => i.status === 'active'),
    restricted: ids.filter((i) => i.status === 'restricted'),
    logged_out: ids.filter((i) => i.status === 'logged_out'),
    gone: ids.filter((i) => i.status === 'banned' || i.status === 'retired'),
    all: ids,
  }

  return (
    <>
      <div className="mb-4 flex gap-1.5 overflow-x-auto">
        {(Object.keys(GROUPS) as Group[]).map((g) => (
          <Chip key={g} href={`/outreach/ids?f=${g}`} on={g === group}>{GROUPS[g]} · {groups[g].length}</Chip>
        ))}
      </div>
      <IdManager ids={groups[group]} isAdmin={isAdmin} showAdd />
      {!groups[group].length && (
        <EmptyState title={ids.length ? 'No IDs here' : 'No outreach IDs yet.'}>
          {ids.length ? 'Nothing in this group right now.' : isAdmin ? 'Add your first LinkedIn ID to start tracking.' : 'An admin adds the LinkedIn IDs.'}
        </EmptyState>
      )}
    </>
  )
}
