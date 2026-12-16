// The day at a glance (from the Outreach numbers) and, for admins and
// reviewers, who is behind them per sending ID (from Scout). Names are
// prospect data: plain text only, never in links.  Tags: OUTREACH LEADS SEC-XSS
import Link from 'next/link'
import { DAY_ACTIONS, type DayPeople } from '@/lib/linkedin/day'
import type { OutreachLog } from '@/lib/outreach/metrics'

type Ids = { id: string; person: string }[]

export function DaySummary({ dateLabel, logs }: { dateLabel: string; logs: OutreachLog[] }) {
  const used = logs.filter((l) => l.sent + l.accepted + l.messages + l.followups + l.replies > 0).length
  const sum = (k: 'sent' | 'accepted' | 'messages' | 'followups' | 'replies' | 'positive') => logs.reduce((a, l) => a + l[k], 0)
  const parts = [
    `${used} ${used === 1 ? 'ID' : 'IDs'} used`, `${sum('sent')} requests`, `${sum('accepted')} accepted`,
    `${sum('messages')} DMs`, `${sum('followups')} follow-ups`, `${sum('replies')} replies`, `${sum('positive')} positive`,
  ]
  return (
    <p className="mb-3 rounded-lg border border-line bg-surface px-3 py-2 text-sm">
      <span className="font-semibold">{dateLabel}:</span> <span className="text-ink-soft">{parts.join(' · ')}</span>
    </p>
  )
}

export function ScoutWho({ by, ids }: { by: Map<string, DayPeople>; ids: Ids }) {
  if (by.size === 0) return null
  const name = new Map(ids.map((i) => [i.id, i.person]))
  const keys = [...by.keys()].sort((a, b) => (name.get(a) ?? 'zzz').localeCompare(name.get(b) ?? 'zzz'))
  return (
    <details className="card mb-4">
      <summary className="cursor-pointer text-sm font-medium">Who, from Scout <span className="font-normal text-ink-soft">· the people behind these numbers</span></summary>
      <ul className="mt-3 space-y-2">
        {keys.map((k) => {
          const p = by.get(k)!
          const line = DAY_ACTIONS.filter((a) => p[a.key].length).map((a) => `${p[a.key].length} ${a.label.toLowerCase()}`).join(' · ')
          return (
            <li key={k || 'none'}>
              <details className="rounded-lg border border-line px-3 py-2">
                <summary className="cursor-pointer text-sm">
                  <span className="font-medium">{k ? name.get(k) ?? 'Unknown ID' : 'No ID'}</span> <span className="text-ink-soft">· {line}</span>
                </summary>
                <dl className="mt-2 space-y-1.5 text-sm">
                  {DAY_ACTIONS.filter((a) => p[a.key].length).map((a) => (
                    <div key={a.key} className="grid gap-1 sm:grid-cols-[7rem_1fr]">
                      <dt className="text-ink-soft">{a.label}</dt>
                      <dd className="break-words">{p[a.key].join(', ')}</dd>
                    </div>
                  ))}
                </dl>
                {k && <Link href={`/leads/linkedin?sender=${k}`} className="link mt-2 inline-block text-sm">Open {name.get(k) ?? 'this ID'} in Scout →</Link>}
              </details>
            </li>
          )
        })}
      </ul>
    </details>
  )
}
