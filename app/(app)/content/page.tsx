// Content → This week: every post due this week (or overdue), and each active
// person's posts this week against their target.  Tags: CONTENT
import Link from 'next/link'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { getMembers, nameMap } from '@/lib/data/members'
import { loadPeople, loadPosts } from '@/lib/content/load'
import { KIND_LABEL, STAGE_LABEL, weekOf } from '@/lib/content/types'
import { dateInZone, formatDate } from '@/lib/dates'
import { EmptyState } from '@/components/ui/states'
import { Pill } from '../leads/ui'
import { StageMover } from './controls'

export const metadata: Metadata = { title: 'Content' }

export default async function ContentWeek() {
  const ctx = await requireContext(['admin'])
  const org = ctx.organization.id
  const tz = ctx.organization.timezone
  const [people, posts, members] = await Promise.all([loadPeople(org), loadPosts(org), getMembers(org)])
  const names = nameMap(members)
  const today = dateInZone(tz)
  const week = weekOf(today)
  const byId = new Map(people.map((p) => [p.id, p]))

  const due = posts.filter((p) => p.stage !== 'posted' && p.due_date !== null && p.due_date <= week.to)
    .sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''))
  const active = people.filter((p) => p.status === 'active')
  const postedIn = (personId: string) => posts.filter((x) => x.person_id === personId && x.posted_at
    && dateInZone(tz, new Date(x.posted_at)) >= week.from && dateInZone(tz, new Date(x.posted_at)) <= week.to).length

  if (people.length === 0) {
    return <EmptyState title="Nobody in Content yet.">Add your team under In-house and your clients under Clients.</EmptyState>
  }

  return (
    <>
      <p className="muted mb-3">Week of {formatDate(week.from)} – {formatDate(week.to)}.</p>
      <h2 className="h2 mb-2">Due this week</h2>
      {due.length === 0
        ? <p className="muted mb-6">Nothing due this week.</p>
        : (
          <ul className="mb-6 space-y-2">
            {due.map((p) => {
              const who = byId.get(p.person_id)
              const late = p.due_date! < today
              return (
                <li key={p.id} className="card flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <p className="font-medium break-words">{p.topic}</p>
                    <p className="text-sm text-ink-soft">
                      {who ? <Link href={`/content/p/${who.id}`} className="link">{who.name}</Link> : '—'}
                      {who && ` · ${KIND_LABEL[who.kind]}`}{p.owner_id && ` · ${names.get(p.owner_id) ?? '—'}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={late ? 'danger' : 'neutral'}>{late ? 'Overdue · ' : ''}Due {formatDate(p.due_date!)}</Pill>
                    <Pill tone="info">{STAGE_LABEL[p.stage]}</Pill>
                    <StageMover id={p.id} stage={p.stage} />
                  </div>
                </li>
              )
            })}
          </ul>
        )}

      <h2 className="h2 mb-2">Posted this week vs target</h2>
      <ul className="space-y-2">
        {active.map((p) => {
          const n = postedIn(p.id)
          const pct = p.posts_per_week ? Math.min(100, (n / p.posts_per_week) * 100) : 0
          return (
            <li key={p.id} className="card grid items-center gap-2 py-3 sm:grid-cols-[14rem_1fr_9rem]">
              <Link href={`/content/p/${p.id}`} className="truncate font-medium hover:underline">{p.name} <span className="font-normal text-ink-soft">· {KIND_LABEL[p.kind]}</span></Link>
              <div className="h-2 rounded-full bg-canvas"><div className={`h-full rounded-full ${n >= p.posts_per_week ? 'bg-success' : 'bg-brand'}`} style={{ width: `${pct}%` }} /></div>
              <span className="text-sm tabular-nums sm:text-right"><b>{n}</b> <span className="text-ink-soft">of {p.posts_per_week}</span></span>
            </li>
          )
        })}
        {active.length === 0 && <li className="muted">No active people.</li>}
      </ul>
    </>
  )
}
