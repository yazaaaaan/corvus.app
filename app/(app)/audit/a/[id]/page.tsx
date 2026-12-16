// One audit: the profile score and its fixes, or the posts ranked by
// engagement and what the numbers say.  Tags: AUDIT
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireContext } from '@/lib/auth/context'
import { loadAudit, type AuditFull } from '@/lib/audit/load'
import { pct, type PostsResult, type ProfileResult } from '@/lib/audit/audit'
import { WHOSE_LABEL } from '@/lib/audit/types'
import { Pill } from '../../../leads/ui'
import { CopyButton, DeleteAudit, FinishAudit } from '../../controls'

export const metadata: Metadata = { title: 'Audit' }

const scoreTone = (s: number, max: number) => (s / max >= 0.75 ? 'success' : s / max >= 0.5 ? 'warn' : 'danger')

function Block({ title, text }: { title: string; text: string }) {
  if (!text.trim()) return null
  return (
    <section className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <CopyButton text={text} />
      </div>
      <p className="whitespace-pre-wrap break-words rounded-lg bg-canvas p-3 text-sm">{text}</p>
    </section>
  )
}

function Profile({ a, r }: { a: AuditFull; r: ProfileResult }) {
  const lost = [...r.items].sort((x, y) => (y.points - y.score) - (x.points - x.score))
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="card space-y-3" aria-labelledby="score-h">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="score-h" className="h2">Profile score</h2>
          <span className="text-3xl font-bold tabular-nums">{r.total}<span className="text-base font-normal text-ink-soft">/100</span></span>
        </div>
        {r.summary && <p className="text-sm">{r.summary}</p>}
        <ul className="divide-y divide-line">
          {lost.map((i) => (
            <li key={i.id} className="flex items-start gap-3 py-2">
              <span className="w-14 shrink-0"><Pill tone={scoreTone(i.score, i.points)}>{i.score}/{i.points}</Pill></span>
              <span className="min-w-0 text-sm">
                <b>{i.label}</b>
                <span className="block text-ink-soft">{i.note}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="hint">Sorted by points lost, so the top rows are what to fix first.</p>
      </section>
      <section className="card space-y-4" aria-labelledby="fix-h">
        <h2 id="fix-h" className="h2">Copy-ready fixes</h2>
        {!r.fixes ? <FinishAudit id={a.id} kind="profile" /> : (
          <>
            <p className="text-sm">
              With all of these pasted in: about <b>{r.fixes.new_total}/100</b> (now {r.total}). {r.fixes.remaining}
            </p>
            <section className="space-y-1.5">
              <h3 className="text-sm font-semibold">Headline: pick one</h3>
              <ul className="space-y-1.5">
                {r.fixes.headlines.map((h) => (
                  <li key={h} className="flex items-start justify-between gap-2 rounded-lg bg-canvas p-3 text-sm">
                    <span className="break-words">{h}</span><CopyButton text={h} />
                  </li>
                ))}
              </ul>
            </section>
            <Block title="About: first two lines" text={r.fixes.about_open} />
            <Block title="About: the rest" text={r.fixes.about_body} />
            <Block title="Current role" text={r.fixes.current_role} />
            <Block title="Featured: pin these" text={r.fixes.featured.map((f) => `- ${f}`).join('\n')} />
            <Block title="Banner text" text={r.fixes.banner} />
            <p className="hint">Anything in [square brackets] is a fact we didn’t have: fill it in before pasting.</p>
          </>
        )}
      </section>
    </div>
  )
}

function Posts({ a, r }: { a: AuditFull; r: PostsResult }) {
  const ranked = [...r.posts].sort((x, y) => y.engagement_rate - x.engagement_rate)
  const top = ranked.slice(0, 5)
  const bottom = ranked.length > 5 ? ranked.slice(-Math.min(5, ranked.length - 5)).reverse() : []
  const row = (p: (typeof ranked)[number]) => (
    <tr key={p.n} className="border-t border-line align-top">
      <td className="py-2 pr-3 font-semibold tabular-nums">{pct(p.engagement_rate)}</td>
      <td className="py-2 pr-3 break-words">#{p.n} {p.title}{p.format && <span className="text-ink-soft"> · {p.format}</span>}{p.date && <span className="text-ink-soft"> · {p.date}</span>}</td>
      <td className="py-2 pr-3 text-right tabular-nums">{p.impressions.toLocaleString('en-IN')}</td>
      <td className="py-2 pr-3 text-right tabular-nums">{p.comments}</td>
      <td className="py-2 text-right tabular-nums">{p.reach_multiple === null ? '–' : `${p.reach_multiple.toFixed(1)}×`}</td>
    </tr>
  )
  const table = (title: string, rows: typeof ranked) => rows.length > 0 && (
    <section className="card overflow-x-auto">
      <h2 className="h2 mb-2">{title}</h2>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-ink-soft">
          <tr><th className="pb-1 pr-3 font-medium">Engagement</th><th className="pb-1 pr-3 font-medium">Post</th><th className="pb-1 pr-3 text-right font-medium">Impressions</th><th className="pb-1 pr-3 text-right font-medium">Comments</th><th className="pb-1 text-right font-medium">Reach</th></tr>
        </thead>
        <tbody>{rows.map(row)}</tbody>
      </table>
    </section>
  )
  return (
    <div className="space-y-6">
      <p className="muted">
        {r.posts.length} posts{r.followers ? ` · ${r.followers.toLocaleString('en-IN')} followers` : ''}. Engagement = (reactions + comments + reposts) ÷ impressions. Reach = impressions ÷ followers{r.followers ? '' : ' (add followers to see it)'}.
      </p>
      <section className="card space-y-3" aria-labelledby="what-h">
        <h2 id="what-h" className="h2">What the data says</h2>
        {!r.findings ? <FinishAudit id={a.id} kind="posts" /> : (
          <>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              {r.findings.findings.map((f) => (
                <li key={f.claim}>
                  <b>{f.claim}</b> <Pill tone={f.confidence === 'high' ? 'success' : f.confidence === 'medium' ? 'warn' : 'neutral'}>{f.confidence} confidence</Pill>
                  <span className="block text-ink-soft">{f.evidence}</span>
                </li>
              ))}
            </ol>
            <div className="grid gap-3 sm:grid-cols-2">
              <p className="rounded-lg border border-line p-3 text-sm"><b className="text-danger">Stop:</b> {r.findings.stop}</p>
              <p className="rounded-lg border border-line p-3 text-sm"><b className="text-success">Do more:</b> {r.findings.do_more}</p>
            </div>
            {r.findings.caveat && <p className="hint">{r.findings.caveat}</p>}
          </>
        )}
      </section>
      <div className="grid gap-6 xl:grid-cols-2">
        {table('Top 5 by engagement', top)}
        {table('Bottom 5', bottom)}
      </div>
    </div>
  )
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireContext(['admin', 'reviewer'])
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const a = await loadAudit(ctx.organization.id, id)
  if (!a) notFound()
  const back = a.kind === 'profile' ? '/audit' : '/audit/posts'
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={back} className="link text-sm">← All {a.kind} audits</Link>
          <h2 className="mt-1 text-xl font-semibold break-words">{a.name}</h2>
          <p className="muted">
            {a.kind === 'profile' ? 'Profile audit' : 'Posts audit'} · {WHOSE_LABEL[a.whose]} · {new Date(a.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: ctx.organization.timezone })}
            {a.profile_url && <>{' · '}<a href={a.profile_url} target="_blank" rel="noopener noreferrer" className="link">LinkedIn ↗</a></>}
          </p>
        </div>
        <DeleteAudit id={a.id} back={back} />
      </header>
      {a.kind === 'profile' ? <Profile a={a} r={a.result as ProfileResult} /> : <Posts a={a} r={a.result as PostsResult} />}
    </div>
  )
}
