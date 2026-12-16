'use client'
// The interview: one question at a time, answer, next. Saved answers fill the
// story bank below, grouped by topic.  Tags: BRAIN UX-STATES
import { useState } from 'react'
import { api } from '@/lib/client/api'
import { TOPICS, type Entry, type NextQuestion, type Topic } from '@/lib/brain/interview'

const LABEL: Record<Topic, string> = { story: 'Stories', win: 'Wins', client: 'Clients', opinion: 'Opinions', offer: 'Offers', voice: 'Voice', idea: 'Ideas' }

export function Interviewer({ firstName, initial }: { firstName: string; initial: Entry[] }) {
  const [entries, setEntries] = useState<Entry[]>(initial)
  const [q, setQ] = useState<NextQuestion | null>(null)
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function next(save: boolean) {
    setBusy(true); setError('')
    const last = save && q && answer.trim() ? { topic: q.topic, question: q.question, answer: answer.trim() } : null
    const res = await api<{ next: NextQuestion; ai: boolean }>('/api/brain/interview', 'POST', { last })
    setBusy(false)
    if (!res.ok) { setError(res.message); return }
    if (last) setEntries((e) => [last, ...e])
    setAnswer(''); setQ(res.data.next)
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
      <section className="card brain-card">
        {!q ? (
          <div className="py-6">
            <p className="h1 !text-3xl">{entries.length ? `Welcome back${firstName ? `, ${firstName}` : ''}.` : `Let’s get to know you${firstName ? `, ${firstName}` : ''}.`}</p>
            <p className="muted mt-2 max-w-md">{entries.length ? `${entries.length} answers saved. The next question builds on them.` : 'The interviewer asks about real moments, numbers and opinions. Short answers are fine.'}</p>
            <button type="button" className="btn-primary mt-5" disabled={busy} onClick={() => next(false)}>{busy ? 'Thinking…' : entries.length ? 'Next question' : 'Start the interview'}</button>
          </div>
        ) : (
          <form className="brain-q" key={q.question} onSubmit={(e) => { e.preventDefault(); void next(true) }}>
            <p className="font-mono text-xs uppercase tracking-[0.12em] text-brand">{LABEL[q.topic]}</p>
            <p className="mt-2 font-[family-name:var(--font-display)] text-[28px] leading-tight">{q.question}</p>
            {q.why && <p className="muted mt-2 text-sm">{q.why}</p>}
            <label className="sr-only" htmlFor="brain-answer">Your answer</label>
            <textarea id="brain-answer" className="input mt-4 min-h-36 w-full" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Say it the way you'd tell a friend." maxLength={8000} />
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="submit" className="btn-primary" disabled={busy || !answer.trim()}>{busy ? 'Saving…' : 'Save and continue'}</button>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => next(false)}>Skip</button>
            </div>
          </form>
        )}
        {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      </section>

      <section aria-label="Story bank" className="grid content-start gap-3">
        <p className="font-mono text-xs uppercase tracking-[0.12em] text-ink-soft">Story bank · {entries.length}</p>
        <div className="flex flex-wrap gap-1.5">
          {TOPICS.map((t) => {
            const n = entries.filter((e) => e.topic === t).length
            return <span key={t} className={`rounded-full border px-2.5 py-1 text-xs ${n ? 'border-brand text-brand' : 'border-line text-ink-soft'}`}>{LABEL[t]} {n}</span>
          })}
        </div>
        <ul className="grid gap-2">
          {entries.slice(0, 12).map((e, i) => (
            <li key={`${i}-${e.question}`} className="card brain-entry !p-4">
              <p className="text-xs text-ink-soft">{e.question}</p>
              <p className="mt-1 line-clamp-3 text-sm">{e.answer}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
