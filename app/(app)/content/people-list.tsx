// In-house or Clients: the people we make content for, with this week's
// progress against their target.  Tags: CONTENT
import Link from 'next/link'
import { requireContext } from '@/lib/auth/context'
import { getMembers, nameMap } from '@/lib/data/members'
import { loadPeople, loadPosts } from '@/lib/content/load'
import { KIND_LABEL, weekOf, type Kind } from '@/lib/content/types'
import { dateInZone } from '@/lib/dates'
import { EmptyState } from '@/components/ui/states'
import { Pill } from '../leads/ui'
import { PersonDialog } from './controls'

const STATUS_TONE = { active: 'success', paused: 'warn', ended: 'neutral' } as const

export async function PeopleList({ kind }: { kind: Kind }) {
  const ctx = await requireContext(['admin'])
  const org = ctx.organization.id
  const [people, members] = await Promise.all([loadPeople(org, kind), getMembers(org)])
  const posts = await loadPosts(org, { personIds: people.map((p) => p.id) })
  const names = nameMap(members)
  const team = members.filter((m) => m.status === 'active' && !m.removed).map((m) => ({ id: m.user_id, name: m.name }))
  const tz = ctx.organization.timezone
  const week = weekOf(dateInZone(tz))
  const today = dateInZone(tz)

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="muted">{people.length} {people.length === 1 ? 'person' : 'people'} in {KIND_LABEL[kind]}.</p>
        <PersonDialog kind={kind} members={team} trigger={kind === 'client' ? 'Add client' : 'Add person'} />
      </div>
      {people.length === 0
        ? <EmptyState title={kind === 'client' ? 'No clients yet.' : 'No in-house people yet.'}>Press “{kind === 'client' ? 'Add client' : 'Add person'}” to start.</EmptyState>
        : (
          <ul className="space-y-3">
            {people.map((p) => {
              const mine = posts.filter((x) => x.person_id === p.id)
              const postedThisWeek = mine.filter((x) => x.posted_at && dateInZone(tz, new Date(x.posted_at)) >= week.from && dateInZone(tz, new Date(x.posted_at)) <= week.to).length
              const inProgress = mine.filter((x) => x.stage !== 'posted').length
              const overdue = mine.filter((x) => x.stage !== 'posted' && x.due_date && x.due_date < today).length
              const pct = p.posts_per_week ? Math.min(100, (postedThisWeek / p.posts_per_week) * 100) : 0
              return (
                <li key={p.id}>
                  <article className="card space-y-2">
                    <header className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="font-semibold break-words">
                          <Link href={`/content/p/${p.id}`} className="hover:underline">{p.name}</Link>
                          {p.role && <span className="font-normal text-ink-soft"> · {p.role}</span>}
                        </h2>
                        <p className="muted break-words">
                          {[p.writer_id ? `Writer: ${names.get(p.writer_id) ?? '—'}` : null, p.designer_id ? `Designer: ${names.get(p.designer_id) ?? '—'}` : null,
                            p.start_date ? `Since ${p.start_date}` : null].filter(Boolean).join(' · ') || 'No team assigned'}
                          {p.linkedin_url && <>{' · '}<a href={p.linkedin_url} target="_blank" rel="noopener noreferrer" className="link">LinkedIn ↗</a></>}
                        </p>
                      </div>
                      <Pill tone={STATUS_TONE[p.status]}>{p.status === 'active' ? 'Active' : p.status === 'paused' ? 'Paused' : 'Ended'}</Pill>
                    </header>
                    <div className="flex items-center gap-3">
                      <div className="h-2 flex-1 rounded-full bg-canvas"><div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></div>
                      <span className="text-sm tabular-nums"><b>{postedThisWeek}</b> <span className="text-ink-soft">of {p.posts_per_week} posted this week</span></span>
                    </div>
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="text-ink-soft">{inProgress} in progress</span>
                      {overdue > 0 && <Pill tone="danger">{overdue} overdue</Pill>}
                      <Link href={`/content/p/${p.id}`} className="link ml-auto">Open board →</Link>
                    </p>
                  </article>
                </li>
              )
            })}
          </ul>
        )}
    </>
  )
}
