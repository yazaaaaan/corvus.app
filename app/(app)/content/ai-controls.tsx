'use client'
// Content AI: the voice profile form, "Suggest ideas" and the post editor
// (Write with AI, rework with a note, edit by hand, copy). Claude runs on the
// server; the database re-checks that the caller is an admin.
// Tags: CONTENT UX-STATES UX-A11Y
import { useId, useRef, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'
import { IDEA_COUNTS, MAX_POST_CHARS, MAX_VOICE_SOURCE, VOICE_QUESTIONS, voiceQuestionsText, type VoiceMode } from '@/lib/content/ai'
import type { ContentPerson, ContentPost } from '@/lib/content/types'

function useCall() {
  const [working, setWorking] = useState(false)
  const [refreshing, refresh] = useRefresh()
  async function call(path: string, body: Record<string, unknown>, done: string, method: 'POST' | 'PATCH' = 'POST', timeoutMs?: number) {
    setWorking(true)
    const res = await api(path, method, body, timeoutMs ? { timeoutMs } : undefined)
    setWorking(false)
    if (!res.ok) return res.message
    toast(done)
    refresh()
    return null
  }
  return { busy: working || refreshing, working, call, refresh }
}

const VOICE_FIELDS = [
  { name: 'voice', label: 'How they sound', max: 4000, rows: 4,
    hint: 'Tone, sentence style, words they use or never use, emojis or not. e.g. "Direct and warm, short sentences, a dry joke now and then, no emojis, says folks not guys."' },
  { name: 'pillars', label: 'What they post about', max: 2000, rows: 3,
    hint: 'Their 3–5 content pillars and what they know first-hand. e.g. "Hiring engineers in India; fundraising lessons; building in public at Acme."' },
  { name: 'audience', label: 'Who reads them', max: 1000, rows: 2, hint: 'e.g. "Seed to Series A founders and VCs in the US and India."' },
  { name: 'avoid', label: 'Never say / avoid', max: 1000, rows: 2, hint: 'Topics, claims or phrases that are off-limits. e.g. "No politics, never name clients, don’t say thrilled."' },
  { name: 'sample_posts', label: 'Example posts', max: 15000, rows: 8,
    hint: 'Paste 3–5 of their best posts (one after another). This is the strongest guide to their voice.' },
] as const

type VoiceDraft = Record<(typeof VOICE_FIELDS)[number]['name'], string>

/** "Fill with AI": paste their LinkedIn posts, or answer 8 questions; Claude fills the form below (not saved yet). */
function VoiceFiller({ person, onFill }: { person: ContentPerson; onFill: (v: VoiceDraft) => void }) {
  const fid = useId()
  const [mode, setMode] = useState<VoiceMode>(person.kind === 'client' ? 'posts' : 'interview')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function fill() {
    setBusy(true)
    setError(null)
    const res = await api<VoiceDraft>(`/api/content/people/${person.id}/voice/draft`, 'POST', { mode, text }, { timeoutMs: 150_000 })
    setBusy(false)
    if (!res.ok) { setError(res.message); return }
    onFill(res.data)
    toast('Filled in below. Check it, edit anything, then Save.')
  }
  async function copyQuestions() {
    try { await navigator.clipboard.writeText(voiceQuestionsText()); toast('Questions copied: send them on WhatsApp or email') } catch { toast('Couldn’t copy', 'error') }
  }

  return (
    <section aria-labelledby={`${fid}-h`} className="space-y-2 rounded-xl border border-brand/30 bg-brand/5 p-3">
      <h3 id={`${fid}-h`} className="text-sm font-semibold">✦ Fill with AI</h3>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Fill from">
        {([['posts', 'From their LinkedIn posts'], ['interview', 'Answer a few questions']] as const).map(([m, label]) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
            className={`rounded-full border px-3 py-1.5 text-[13px] font-medium ${mode === m ? 'border-ink bg-ink text-surface' : 'border-line bg-surface text-ink-soft hover:text-ink'}`}>
            {label}
          </button>
        ))}
      </div>
      {mode === 'posts' ? (
        <p className="text-xs text-ink-soft">
          Open their LinkedIn profile → <b>Activity</b> → <b>Posts</b>, scroll down a little so 5–10 posts load, press <b>Ctrl+A</b> then <b>Ctrl+C</b>, and paste here. The clutter is fine; Gemini picks out their own posts.
        </p>
      ) : (
        <div className="space-y-1.5 text-xs text-ink-soft">
          <p>Answer these in the box, the way you normally type (short, messy and Hinglish are all fine; how you write is part of your voice):</p>
          <ol className="list-decimal space-y-0.5 pl-5">{VOICE_QUESTIONS.map((q) => <li key={q}>{q}</li>)}</ol>
          <button type="button" className="link" onClick={copyQuestions}>Copy the questions</button> to send to a client or teammate, then paste their answers back here.
        </div>
      )}
      <label htmlFor={`${fid}-t`} className="sr-only">{mode === 'posts' ? 'Pasted LinkedIn posts' : 'Your answers'}</label>
      <textarea id={`${fid}-t`} className="input" rows={6} maxLength={MAX_VOICE_SOURCE} value={text} onChange={(e) => setText(e.target.value)}
        placeholder={mode === 'posts' ? 'Paste their LinkedIn activity page here…' : '1. I run… 2. …'} />
      {error && <p role="alert" className="field-error">{error}</p>}
      <button type="button" className="btn-ai" disabled={busy || text.trim().length < 80} onClick={fill}>
        {busy ? 'Reading… (up to a minute)' : '✦ Fill the profile'}
      </button>
    </section>
  )
}

export function VoiceDialog({ person, trigger = 'Voice profile', triggerClass = 'btn-secondary' }: { person: ContentPerson; trigger?: string; triggerClass?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const fid = useId()
  const { busy, call } = useCall()
  const [error, setError] = useState<string | null>(null)

  function fillForm(v: VoiceDraft) {
    for (const x of VOICE_FIELDS) {
      const el = form.current?.elements.namedItem(x.name)
      if (el instanceof HTMLTextAreaElement && v[x.name]) el.value = v[x.name]
    }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setError(null)
    const body = Object.fromEntries(VOICE_FIELDS.map((x) => [x.name, String(f.get(x.name) ?? '')]))
    const err = await call(`/api/content/people/${person.id}/voice`, body, 'Voice profile saved')
    if (err) setError(err)
    else ref.current?.close()
  }

  return (
    <>
      <button type="button" className={triggerClass} onClick={() => { setError(null); ref.current?.showModal() }}>{trigger}</button>
      <dialog ref={ref} aria-labelledby={`${fid}-h`} className="sheet sm:w-[min(44rem,calc(100vw-2rem))]">
        <form ref={form} onSubmit={submit} className="space-y-3 p-4">
          <h2 id={`${fid}-h`} className="h2">{person.name}’s voice</h2>
          <p className="muted">The AI writes every post and idea from this. The more specific, the more it sounds like them.</p>
          <VoiceFiller person={person} onFill={fillForm} />
          {VOICE_FIELDS.map((x) => (
            <div key={x.name}>
              <label htmlFor={`${fid}-${x.name}`} className="label">{x.label}</label>
              <textarea id={`${fid}-${x.name}`} name={x.name} className="input" rows={x.rows} maxLength={x.max}
                defaultValue={person[x.name]} aria-describedby={`${fid}-${x.name}-hint`} />
              <p id={`${fid}-${x.name}-hint`} className="mt-1 text-xs text-ink-soft">{x.hint}</p>
            </div>
          ))}
          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

export function IdeasButton({ personId, ready, perWeek }: { personId: string; ready: boolean; perWeek: number }) {
  const ref = useRef<HTMLDialogElement>(null)
  const fid = useId()
  const { busy, working, call } = useCall()
  const [error, setError] = useState<string | null>(null)
  const preset = IDEA_COUNTS.reduce((best, n) => (Math.abs(n - perWeek) < Math.abs(best - perWeek) ? n : best), 5)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const count = Number(new FormData(e.currentTarget).get('count') ?? 5)
    setError(null)
    const err = await call(`/api/content/people/${personId}/ideas`, { count }, `${count} ideas added to Idea`, 'POST', 90_000)
    if (err) setError(err)
    else ref.current?.close()
  }

  return (
    <>
      <button type="button" className="btn-ai" disabled={!ready} title={ready ? undefined : 'Fill in the voice profile first'}
        onClick={() => { setError(null); ref.current?.showModal() }}>✦ Suggest ideas</button>
      <dialog ref={ref} aria-labelledby={`${fid}-h`} className="sheet sm:w-[min(28rem,calc(100vw-2rem))]">
        <form onSubmit={submit} className="space-y-3 p-4">
          <h2 id={`${fid}-h`} className="h2">Suggest post ideas</h2>
          <p className="muted">Claude reads their voice profile, their Brain answers and the topics already on the board, then adds new ideas at Idea, spread across the next 7 days.</p>
          <fieldset>
            <legend className="label">How many</legend>
            <div className="flex gap-2">
              {IDEA_COUNTS.map((n) => (
                <label key={n} className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm">
                  <input type="radio" name="count" value={n} defaultChecked={n === preset} /> {n}
                </label>
              ))}
            </div>
          </fieldset>
          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>{working ? 'Thinking… (up to a minute)' : busy ? 'Adding…' : 'Suggest'}</button>
          </div>
        </form>
      </dialog>
    </>
  )
}

/** The post text: write with AI, rework with a note, edit by hand, copy. */
export function DraftDialog({ post, ready, personName }: { post: ContentPost; ready: boolean; personName: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const fid = useId()
  const { busy, working, call, refresh } = useCall()
  const [text, setText] = useState(post.draft)
  const [saved, setSaved] = useState(post.draft) // what the server has now
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  // The versions Claude just wrote (fresh drafts come as three, each with a different hook).
  const [options, setOptions] = useState<{ hook: string; text: string }[]>([])
  const [usedStories, setUsedStories] = useState(0)
  const dirty = text.trim() !== saved.trim()

  async function write() {
    setError(null)
    const res = await api<{ draft: string; options?: { hook: string; text: string }[]; stories?: number }>(`/api/content/posts/${post.id}/write`, 'POST', { instructions: note }, { timeoutMs: 180_000 })
    if (!res.ok) { setError(res.message); return }
    setText(res.data.draft)
    setSaved(res.data.draft)
    setOptions(res.data.options && res.data.options.length > 1 ? res.data.options : [])
    setUsedStories(res.data.stories ?? 0)
    setNote('')
    toast(saved ? 'Reworked' : res.data.options && res.data.options.length > 1 ? `${res.data.options.length} versions written` : 'Post written')
    refresh()
  }
  const [writing, setWriting] = useState(false)
  async function runWrite() { setWriting(true); await write(); setWriting(false) }

  async function saveEdit() {
    setError(null)
    const err = await call(`/api/content/posts/${post.id}/write`, { draft: text }, 'Post text saved', 'PATCH')
    if (err) setError(err)
    else setSaved(text)
  }
  async function copy() {
    try { await navigator.clipboard.writeText(text); toast('Copied, ready to paste into LinkedIn') } catch { toast('Couldn’t copy; select the text and copy it', 'error') }
  }
  function close() { ref.current?.close() }

  const label = post.draft ? (post.draft_source === 'ai' ? 'Open post (AI draft)' : 'Open post') : ready ? '✦ Write with AI' : 'Write post'
  return (
    <>
      <button type="button" className={post.draft ? 'btn-ghost btn-sm' : ready ? 'btn-ai btn-sm' : 'btn-secondary btn-sm'}
        onClick={() => { setText(post.draft); setSaved(post.draft); setOptions([]); setError(null); ref.current?.showModal() }}>{label}</button>
      <dialog ref={ref} aria-labelledby={`${fid}-h`} className="sheet sm:w-[min(44rem,calc(100vw-2rem))]">
        <div className="space-y-3 p-4">
          <h2 id={`${fid}-h`} className="h2 break-words">{post.topic}</h2>
          <p className="muted">For {personName}.{post.angle && <> Angle: {post.angle}</>}</p>
          {options.length > 1 && (
            <div className="draft-options">
              <p className="label">Pick a version{usedStories > 0 && <span className="font-normal text-ink-soft">, written from {usedStories} Brain {usedStories === 1 ? 'answer' : 'answers'}</span>}</p>
              <div role="radiogroup" aria-label="Versions" className="flex flex-wrap gap-1.5">
                {options.map((o, i) => {
                  const on = text.trim() === o.text.trim()
                  return (
                    <button key={o.hook + i} type="button" role="radio" aria-checked={on}
                      className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${on ? 'border-brand bg-brand text-white' : 'border-line hover:border-brand hover:text-brand'}`}
                      onClick={() => setText(o.text)}>
                      {i + 1}. {o.hook}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          <div>
            <label htmlFor={`${fid}-t`} className="label">Post</label>
            <textarea id={`${fid}-t`} className="input min-h-72 font-[inherit] leading-relaxed" maxLength={MAX_POST_CHARS} value={text}
              onChange={(e) => setText(e.target.value)} placeholder={ready ? 'Press “Write with AI”, or type the post yourself.' : 'Type the post, or fill in the voice profile to let the AI write it.'} />
            <p className={`mt-1 text-right text-xs tabular-nums ${text.length > 2500 ? 'text-warn' : 'text-ink-soft'}`}>{text.length.toLocaleString()} / 3,000</p>
          </div>
          {ready && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1">
                <label htmlFor={`${fid}-n`} className="label">{saved || text ? 'Rework it (optional note)' : 'Anything to include? (optional)'}</label>
                <input id={`${fid}-n`} className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
                  placeholder={saved || text ? 'e.g. shorter, more personal, open with the number' : 'e.g. mention the 40% drop in churn'} autoComplete="off" />
              </div>
              <button type="button" className="btn-ai" disabled={writing || busy || (dirty && Boolean(saved))} onClick={runWrite}
                title={dirty && saved ? 'Save or undo your edit first' : undefined}>
                {writing ? (saved ? 'Reworking…' : 'Writing 3 versions… (up to two minutes)') : saved ? '✦ Rework' : '✦ Write with AI'}
              </button>
            </div>
          )}
          {!ready && (
            <p className="rounded-lg border border-line bg-canvas p-3 text-sm">
              <b>✦ Write with AI</b> appears here once {personName}’s <b>Voice profile</b> is filled in (how they sound and what they post about, or a few of their posts). Close this and press <b>Voice profile</b> at the top of their page.
            </p>
          )}
          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="sheet-actions">
            <button type="button" className="btn-ghost" onClick={close}>Close</button>
            {text && <button type="button" className="btn-secondary" onClick={copy}>Copy</button>}
            {dirty && <button type="button" className="btn-primary" disabled={busy} onClick={saveEdit}>{working ? 'Saving…' : 'Save edit'}</button>}
          </div>
        </div>
      </dialog>
    </>
  )
}
