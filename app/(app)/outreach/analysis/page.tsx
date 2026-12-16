// Analysis: daily / weekly / monthly results vs the previous period, highlights,
// a requests-and-accepts chart, ID ranking by potential score and a breakdown
// by market or niche.  Tags: OUTREACH
import { HoverLink as Link } from '@/components/ui/hover-link'
import type { Metadata } from 'next'
import { requireContext } from '@/lib/auth/context'
import { loadIds, loadLogs, pickDate } from '@/lib/outreach/load'
import { addDays } from '@/lib/dates'
import {
  MIN_SENT, METRICS, PERIODS, aggregate, emptyTotals, fmtDay, fmtPct, isWorkday, periodRange, scoreId, shiftPeriod, workdays,
  type Period, type Score,
} from '@/lib/outreach/metrics'
import { EmptyState } from '@/components/ui/states'
import { IdSheetHost, OpenIdButton } from '../controls'

export const metadata: Metadata = { title: 'Analysis · Outreach tracker' }

const PERIOD_LABEL: Record<Period, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly' }
const TAG_TONE = { success: 'tone-success', warn: 'tone-warn', danger: 'tone-danger', neutral: 'tone-neutral' } as const

function Delta({ v, unit }: { v: number | null; unit: 'pts' | '%' }) {
  if (v == null || !Number.isFinite(v)) return null
  const n = unit === 'pts' ? Math.round(v * 1000) / 10 : Math.round(v * 100)
  if (Math.abs(n) < 0.1) return <span className="text-xs text-ink-soft">no change</span>
  return <span className={`text-xs font-semibold ${n > 0 ? 'text-success' : 'text-danger'}`}>{n > 0 ? '▲' : '▼'} {Math.abs(n)}{unit === 'pts' ? ' pts' : '%'}</span>
}

export default async function OutreachAnalysisPage({ searchParams }: { searchParams: Promise<{ p?: string; date?: string; b?: string }> }) {
  const ctx = await requireContext()
  const org = ctx.organization.id
  const sp = await searchParams
  const p: Period = PERIODS.includes(sp.p as Period) ? (sp.p as Period) : 'week'
  const breakdown = sp.b === 'niche' ? 'niche' : 'market'
  const { date, today } = pickDate(sp.date, ctx.organization.timezone)
  const r = periodRange(p, date, today)
  const from = r.pFrom < r.chartFrom ? r.pFrom : r.chartFrom
  const [ids, logs] = await Promise.all([loadIds(org), loadLogs(org, from, r.chartTo > today ? today : r.chartTo)])
  if (!ids.length) return <EmptyState title="No outreach IDs yet." action={ctx.role === 'admin' ? { href: '/outreach/ids', label: 'Add the first ID' } : undefined} />

  const href = (o: { p?: Period; date?: string; b?: string }) => `/outreach/analysis?${new URLSearchParams({ p, date, b: breakdown, ...o })}`
  const cur = aggregate(logs, r.from, r.to)
  const prev = aggregate(logs, r.pFrom, r.pTo)
  const wd = Math.max(1, workdays(r.from, r.to))
  const c = cur.tot
  const o = prev.tot
  const rows = ids.filter((i) => i.status === 'active' || cur.per.has(i.id))
    .map((i) => ({ i, c: cur.per.get(i.id), s: scoreId(cur.per.get(i.id), prev.per.get(i.id), wd, MIN_SENT[p]) }))
  const rated = rows.filter((x): x is typeof x & { s: Score } => x.s != null).sort((a, b) => b.s.score - a.s.score)
  const unrated = rows.filter((x) => !x.s)

  // Average per logged ID-day, so a half-logged today doesn't drag it down.
  const idDays = (per: Map<string, { days: number }>) => [...per.values()].reduce((a, x) => a + x.days, 0)
  const avg = c.sent / Math.max(1, idDays(cur.per))
  const pAvg = o.sent / Math.max(1, idDays(prev.per))

  const top = rated[0]
  const grow = rated.filter((x) => (x.s.dAcc ?? 0) > 0).sort((a, b) => b.s.dAcc! - a.s.dAcc!)[0]
  const watch = rated.filter((x) => (x.s.dAcc ?? 0) < 0 && x !== top).sort((a, b) => a.s.dAcc! - b.s.dAcc!)[0]

  const days: string[] = []
  for (let d = r.chartFrom; d <= r.chartTo; d = addDays(d, 1)) days.push(d)
  const perDay = days.map((d) => ({ d, ...aggregate(logs, d, d).tot }))
  const maxSent = Math.max(1, ...perDay.map((x) => x.sent))
  const dense = days.length > 10

  const groups = new Map<string, ReturnType<typeof emptyTotals>>()
  for (const x of rows) {
    if (!x.c) continue
    const k = x.i[breakdown] || 'Other'
    const t = groups.get(k) ?? emptyTotals()
    for (const m of METRICS) t[m.k] += x.c[m.k]
    groups.set(k, t)
  }
  const brk = [...groups].map(([k, t]) => ({ k, t, acc: t.sent ? t.accepted / t.sent : 0 })).sort((a, b) => b.acc - a.acc)
  const best = Math.max(0.01, ...brk.map((x) => x.acc))
  const insight = (label: string, x: (typeof rated)[number] | undefined, detail: React.ReactNode) => (
    <div className="flex items-start gap-3 p-3.5 sm:px-4">
      <span className="w-28 shrink-0 pt-0.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">{label}</span>
      {x ? <div className="min-w-0"><p className="truncate font-medium">{x.i.person}</p><p className="text-xs text-ink-soft">{detail}</p></div>
        : <div><p className="text-ink-soft">—</p><p className="text-xs text-ink-soft">Not enough data yet</p></div>}
    </div>
  )

  return (
    <>
      <div className="mb-3 grid grid-cols-3 gap-1 rounded-full border border-line bg-surface p-1">
        {PERIODS.map((k) => (
          <Link key={k} href={href({ p: k, date: today })} aria-current={k === p ? 'true' : undefined}
            className={`rounded-full py-1.5 text-center text-sm font-medium ${k === p ? 'bg-ink text-surface' : 'text-ink-soft hover:text-ink'}`}>{PERIOD_LABEL[k]}</Link>
        ))}
      </div>
      <div className="mb-4 flex items-center gap-2">
        <Link href={href({ date: shiftPeriod(p, date, -1, today) })} className="btn-secondary btn-sm px-2.5" aria-label="Previous period">‹</Link>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-lg font-semibold">{r.title}</p>
          <p className="muted">compared with {r.vs}</p>
        </div>
        {r.to >= today
          ? <span className="btn-secondary btn-sm px-2.5 opacity-40" aria-disabled="true">›</span>
          : <Link href={href({ date: shiftPeriod(p, date, 1, today) })} className="btn-secondary btn-sm px-2.5" aria-label="Next period">›</Link>}
      </div>

      <div className="card grid grid-cols-2 gap-0 p-0 sm:grid-cols-4">
        {[
          { v: String(Math.round(avg * 10) / 10), label: 'Requests per ID / day', delta: o.sent ? <Delta v={pAvg ? avg / pAvg - 1 : null} unit="%" /> : null },
          { v: fmtPct(c.sent ? c.accepted / c.sent : null), label: 'Accept rate', delta: o.sent && c.sent ? <Delta v={c.accepted / c.sent - o.accepted / o.sent} unit="pts" /> : null },
          { v: fmtPct(c.messages ? c.replies / c.messages : null), label: 'Reply rate', delta: o.messages && c.messages ? <Delta v={c.replies / c.messages - o.replies / o.messages} unit="pts" /> : null },
          { v: String(c.positive), label: 'Positive replies', delta: <span className="text-xs text-ink-soft">{o.positive} {r.vs}</span> },
        ].map((t, k) => (
          <div key={t.label} className={`p-4 ${k % 2 ? 'border-l border-line' : ''} ${k > 1 ? 'border-t border-line sm:border-t-0' : ''} ${k === 2 ? 'sm:border-l' : ''}`}>
            <p className="text-2xl font-semibold tabular-nums">{t.v}</p>
            <p className="text-xs text-ink-soft">{t.label}</p>
            <div className="mt-1">{t.delta}</div>
          </div>
        ))}
      </div>

      <h2 className="h2 mt-6 mb-2">Highlights</h2>
      <div className="card divide-y divide-line p-0">
        {insight('Top potential', top, top && `Score ${top.s.score} · ${fmtPct(top.s.acc)} accept rate`)}
        {insight('Fastest growing', grow, grow && <>Accept rate <Delta v={grow.s.dAcc} unit="pts" /> vs {r.vs}</>)}
        {insight('Needs a look', watch, watch && <>Accept rate <Delta v={watch.s.dAcc} unit="pts" /> vs {r.vs}</>)}
      </div>

      <div className="mt-6 mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="h2">Requests &amp; accepts</h2>
        <span className="flex gap-3 text-xs text-ink-soft">
          <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-line" />Sent</span>
          <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-brand" />Accepted</span>
        </span>
      </div>
      <div className="card">
        <div className="grid h-36 items-end" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`, gap: dense ? 3 : 8 }}>
          {perDay.map((x) => {
            const future = x.d > today
            const label = dense ? (days.length <= 16 || x.d.endsWith('-01') || new Date(`${x.d}T00:00:00Z`).getUTCDay() === 1 ? String(+x.d.slice(8)) : '') : `${fmtDay(x.d).slice(0, 2)} ${+x.d.slice(8)}`
            const bar = (
              <>
                {!dense && <span className="text-[11px] text-ink-soft tabular-nums">{x.sent || ''}</span>}
                <div className="flex w-full max-w-8 flex-1 items-end">
                  <div className={`relative w-full overflow-hidden rounded-t-md rounded-b-sm bg-line ${p === 'day' && x.d === date ? 'ring-2 ring-brand' : ''}`} style={{ height: `${(x.sent / maxSent) * 100}%`, minHeight: 3, opacity: future ? 0.3 : 1 }}>
                    <div className="absolute inset-x-0 bottom-0 bg-brand" style={{ height: `${x.sent ? (x.accepted / x.sent) * 100 : 0}%` }} />
                  </div>
                </div>
                <small className="max-w-full overflow-hidden text-center text-[10.5px] leading-tight text-ink-soft">{label}</small>
              </>
            )
            const title = `${fmtDay(x.d)}: ${x.sent} sent, ${x.accepted} accepted`
            return future || !isWorkday(x.d) && !x.sent
              ? <div key={x.d} title={title} className="flex h-full min-w-0 flex-col items-center justify-end gap-1">{bar}</div>
              : <Link key={x.d} href={href({ p: 'day', date: x.d })} title={title} className="flex h-full min-w-0 flex-col items-center justify-end gap-1 hover:opacity-80">{bar}</Link>
          })}
        </div>
      </div>

      <div className="mt-6 mb-2 flex items-baseline justify-between">
        <h2 className="h2">ID ranking</h2>
        <span className="hint">by potential score</span>
      </div>
      <IdSheetHost ids={ids} isAdmin={ctx.role === 'admin'}>
      <div className="card divide-y divide-line p-0">
        {rated.map((x, k) => (
          <OpenIdButton key={x.i.id} outreachId={x.i.id} className="grid w-full grid-cols-[1.25rem_minmax(0,1fr)_4.5rem_3rem] items-center gap-2.5 p-3 text-left hover:bg-canvas sm:px-4">
            <span className="font-mono text-xs text-ink-soft">{k + 1}</span>
            <div className="min-w-0">
              <p className="truncate font-medium">{x.i.person}</p>
              <p className="mt-1 flex min-w-0 items-center gap-1.5">
                <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${TAG_TONE[x.s.tag[1]]}`}>{x.s.tag[0]}</span>
                <span className="truncate text-xs text-ink-soft">{x.c!.sent} sent · {x.c!.positive} positive</span>
              </p>
            </div>
            <div className="text-right">
              <p className="font-semibold tabular-nums">{fmtPct(x.s.acc)}</p>
              {x.s.dAcc == null ? <p className="text-xs text-ink-soft">accept</p> : <Delta v={x.s.dAcc} unit="pts" />}
            </div>
            <div className="flex h-10 flex-col justify-between overflow-hidden rounded-lg border border-line">
              <span className="flex flex-1 items-center justify-center font-mono text-sm font-semibold">{x.s.score}</span>
              <i className={`block h-1 ${x.s.score < 45 ? 'bg-warn' : 'bg-brand'}`} style={{ width: `${x.s.score}%` }} />
            </div>
          </OpenIdButton>
        ))}
        {!rated.length && <p className="p-6 text-center text-ink-soft">Not enough data yet. IDs get ranked once they have {MIN_SENT[p]}+ requests in the period.</p>}
        {unrated.length > 0 && <p className="p-3 text-xs text-ink-soft sm:px-4">Too little data to rate: {unrated.map((x) => x.i.person).join(', ')}</p>}
      </div>
      </IdSheetHost>

      <div className="mt-6 mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="h2">Breakdown</h2>
        <div className="grid w-44 grid-cols-2 gap-1 rounded-full border border-line bg-surface p-1">
          {(['market', 'niche'] as const).map((k) => (
            <Link key={k} href={href({ b: k })} aria-current={k === breakdown ? 'true' : undefined}
              className={`rounded-full py-1 text-center text-sm font-medium capitalize ${k === breakdown ? 'bg-ink text-surface' : 'text-ink-soft hover:text-ink'}`}>{k}</Link>
          ))}
        </div>
      </div>
      <div className="card divide-y divide-line p-0">
        <div className="grid grid-cols-[minmax(0,1fr)_1.5fr_3.25rem_2.25rem] gap-2.5 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-ink-soft sm:px-4">
          <span /><span>Accept rate</span><span>Reply</span><span>Pos</span>
        </div>
        {brk.map((x, k) => (
          <div key={x.k} className="grid grid-cols-[minmax(0,1fr)_1.5fr_3.25rem_2.25rem] items-center gap-2.5 px-3 py-2.5 text-sm sm:px-4">
            <b className="truncate font-medium">{x.k}</b>
            <div className="relative h-6 overflow-hidden rounded-md bg-canvas">
              <div className={`h-full rounded-md ${k ? 'bg-line' : 'bg-brand/25'}`} style={{ width: `${(x.acc / best) * 100}%` }} />
              <span className="absolute top-1/2 left-2 -translate-y-1/2 text-xs font-semibold tabular-nums">{fmtPct(x.acc)}</span>
            </div>
            <span className="text-xs text-ink-soft tabular-nums">{fmtPct(x.t.messages ? x.t.replies / x.t.messages : null)}</span>
            <span className="tabular-nums">{x.t.positive}</span>
          </div>
        ))}
        {!brk.length && <p className="p-6 text-center text-ink-soft">No data in this period.</p>}
      </div>

      <details className="mt-6 border-t border-line pt-4">
        <summary className="cursor-pointer text-sm text-ink-soft">How the potential score works</summary>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          0–100 for the period: accept rate up to 35 (full at 40%+), reply rate up to 25 (full at 30%+), positive replies per 100 requests up to 20 (full at 3+),
          accept-rate trend vs {r.vs} up to 10, logged every working day up to 10. Rising star = 65+ and accept rate up 3+ pts · High potential = 70+ · Growing = up 3+ pts · Slipping = down 3+ pts.
        </p>
      </details>
    </>
  )
}
