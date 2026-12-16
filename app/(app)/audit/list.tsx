// The audit form and the saved audits of one kind.  Tags: AUDIT
import Link from 'next/link'
import { requireContext } from '@/lib/auth/context'
import { loadAudits } from '@/lib/audit/load'
import { WHOSE_LABEL, type AuditKind } from '@/lib/audit/audit'
import { getMembers, nameMap } from '@/lib/data/members'
import { EmptyState } from '@/components/ui/states'
import { Pill } from '../leads/ui'
import { NewAudit } from './controls'

const scoreTone = (s: number) => (s >= 75 ? 'success' : s >= 50 ? 'warn' : 'danger')

export async function AuditList({ kind }: { kind: AuditKind }) {
  const ctx = await requireContext(['admin', 'reviewer'])
  const [audits, members] = await Promise.all([loadAudits(ctx.organization.id, kind), getMembers(ctx.organization.id)])
  const names = nameMap(members)
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <NewAudit kind={kind} />
      <section aria-labelledby="saved-h">
        <h2 id="saved-h" className="h2 mb-3">Saved {kind === 'profile' ? 'profile' : 'posts'} audits</h2>
        {audits.length === 0
          ? <EmptyState title="No audits yet.">Fill in the form to run the first one.</EmptyState>
          : (
            <ul className="space-y-2">
              {audits.map((a) => (
                <li key={a.id}>
                  <Link href={`/audit/a/${a.id}`} className="card flex items-center justify-between gap-3 hover:border-brand">
                    <span className="min-w-0">
                      <span className="block font-semibold break-words">{a.name}</span>
                      <span className="muted block">
                        {WHOSE_LABEL[a.whose]} · {new Date(a.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: ctx.organization.timezone })} · {names.get(a.created_by) ?? 'Someone'}
                      </span>
                    </span>
                    {a.kind === 'profile' && a.score !== null
                      ? <Pill tone={scoreTone(a.score)}>{a.score}/100</Pill>
                      : !a.finished ? <Pill tone="neutral">Not finished</Pill> : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
      </section>
    </div>
  )
}
