// Approvals: Yung's drafts waiting for review, grouped by prospect. Admins
// approve / edit / reject (queued until Yung's next sync); others read.
// Email text is untrusted and shown as plain text only.  Tags: LEADS SEC-XSS
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { loadCompanies, loadDecisions, loadPendingOutbox, loadProspects } from '@/lib/leads/load'
import { ACTION_LABEL, decisionView, fitReasons, personName, type LeadOutbox } from '@/lib/leads/metrics'
import { EmptyState } from '@/components/ui/states'
import { Pill, PlainText } from '../../ui'
import { ApproveAllForProspect, DraftActions } from './actions'

export const metadata: Metadata = { title: 'Lead approvals' }

export default async function LeadApprovals() {
  const ctx = await requireContext(['admin', 'reviewer'])
  const org = ctx.organization.id
  const isAdmin = ctx.role === 'admin'
  const [pending, prospects, companies] = await Promise.all([loadPendingOutbox(org), loadProspects(org), loadCompanies(org)])
  const decisions = await loadDecisions(org, pending.map((o) => o.yung_id))

  if (!pending.length) return <EmptyState title="No drafts waiting for approval." />

  const people = new Map(prospects.map((p) => [p.yung_id, p]))
  const firms = new Map(companies.map((c) => [c.yung_id, c]))
  const groups = new Map<string, LeadOutbox[]>()
  for (const o of pending) groups.set(o.prospect_yung_id, [...(groups.get(o.prospect_yung_id) ?? []), o])
  const sorted = (xs: LeadOutbox[]) => [...xs].sort((a, b) => (a.kind === 'reply' ? -1 : 0) - (b.kind === 'reply' ? -1 : 0) || (a.step ?? 0) - (b.step ?? 0))
  const now = Date.now() // for "queued" vs "stale (over 24 h)"

  return (
    <>
      <p className="muted mb-3">
        {pending.length} {pending.length === 1 ? 'draft' : 'drafts'} for {groups.size} {groups.size === 1 ? 'person' : 'people'}.
        {isAdmin ? ' Decisions are queued and applied by Yung on its next sync.' : ' Only admins can approve.'}
      </p>
      <div className="space-y-5">
        {[...groups.entries()].map(([pid, drafts]) => {
          const p = people.get(pid)
          const c = p ? firms.get(p.company_yung_id) : undefined
          const reasons = fitReasons(c?.signals ?? [])
          const undecided = sorted(drafts).filter((d) => decisionView(decisions.get(d.yung_id) ?? [], now).kind !== 'queued').map((d) => d.yung_id)
          return (
            <section key={pid || 'unknown'} className="card space-y-3" aria-label={`Drafts for ${personName(p)}`}>
              <header className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{personName(p)}{p?.title && <span className="font-normal text-ink-soft">, {p.title}</span>}</h2>
                  <p className="muted">{c?.name ?? 'Unknown company'}{reasons.length > 0 && ` · ${reasons.join(' · ')}`}</p>
                </div>
                {isAdmin && <ApproveAllForProspect ids={undecided} />}
              </header>
              {sorted(drafts).map((d) => {
                const v = decisionView(decisions.get(d.yung_id) ?? [], now)
                return (
                  <article key={d.id} className="rounded-lg border border-line p-3">
                    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                      <Pill tone={d.kind === 'reply' ? 'info' : 'neutral'}>{d.kind === 'reply' ? 'Reply' : `Email ${d.step ?? '?'} of 3`}</Pill>
                      <span className="break-all">to {d.to_email || '—'}</span>
                      {v.kind === 'queued' && <Pill tone="info">{ACTION_LABEL[v.action]} queued — waiting for Yung…</Pill>}
                      {v.kind === 'stale' && <Pill tone="danger">{ACTION_LABEL[v.action]} queued over 24 h ago — Yung hasn&apos;t picked it up</Pill>}
                      {v.kind === 'failed' && <Pill tone="danger">Yung refused: {v.message}</Pill>}
                      {v.kind === 'applied' && v.action === 'edit' && <Pill tone="success">Your edit is in</Pill>}
                    </div>
                    <p className="mb-1 font-medium break-words">{d.subject || '(no subject)'}</p>
                    <PlainText text={d.body} className="max-h-96 overflow-y-auto rounded-md bg-canvas p-3" />
                    {isAdmin && <div className="mt-3"><DraftActions id={d.yung_id} kind={d.kind} subject={d.subject} body={d.body} /></div>}
                  </article>
                )
              })}
            </section>
          )
        })}
      </div>
    </>
  )
}
