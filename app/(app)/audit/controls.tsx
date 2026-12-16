'use client'
// Audit: the new-audit form, step 2 (runs on its own when the result page
// opens), copy buttons and delete. Gemini runs on the server; the database
// re-checks access.  Tags: AUDIT UX-STATES UX-A11Y
import { useEffect, useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'
import { MAX_AUDIT_INPUT, type AuditKind, type Whose } from '@/lib/audit/types'

// Gemini can take a while (and swaps models when one is busy); the server stops at ~26 s.
const AI_TIMEOUT_MS = 45_000

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <fieldset>
      <legend className="label">{label}</legend>
      <div className="mt-1 flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
            className={`rounded-full border px-3 py-1.5 text-[13px] font-medium ${value === v ? 'border-ink bg-ink text-surface' : 'border-line bg-surface text-ink-soft hover:text-ink'}`}>
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

const PROFILE_HINT = 'Open their LinkedIn profile, press Ctrl+A then Ctrl+C (on a phone: share → copy text), and paste it here. Headline, About, Experience, Skills, Recommendations and Activity all help.'
const POSTS_HINT = 'Paste the table from LinkedIn analytics (Analytics → Content → Export, open it, copy the post rows with their header), or just list each post’s first line with its impressions, reactions, comments and reposts.'

export function NewAudit({ kind }: { kind: AuditKind }) {
  const fid = useId()
  const router = useRouter()
  const [whose, setWhose] = useState<Whose>('prospect')
  const [banner, setBanner] = useState<'custom' | 'default' | 'unsure'>('unsure')
  const [photo, setPhoto] = useState<'good' | 'weak' | 'none' | 'unsure'>('unsure')
  const [featured, setFeatured] = useState<'yes' | 'empty' | 'unsure'>('unsure')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true)
    setError(null)
    const followers = String(f.get('followers') ?? '').replace(/[,\s]/g, '')
    const res = await api<{ id: string }>('/api/audits', 'POST', {
      kind, whose, banner, photo, featured,
      name: f.get('name'), profile_url: f.get('profile_url') ?? '', input: f.get('input'),
      followers: followers ? Number(followers) : null,
    }, { timeoutMs: AI_TIMEOUT_MS })
    if (!res.ok) { setBusy(false); setError(res.details?.[0]?.message ?? res.message); return }
    router.push(`/audit/a/${res.data.id}`)
  }

  return (
    <form onSubmit={submit} className="card space-y-4" aria-labelledby={`${fid}-h`}>
      <h2 id={`${fid}-h`} className="h2">{kind === 'profile' ? 'Audit a profile' : 'Audit past posts'}</h2>
      <Choice label="Whose LinkedIn?" value={whose} onChange={setWhose} options={[['prospect', 'Prospect / client'], ['own', 'Our team']] as const} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label">Name</span>
          <input name="name" required maxLength={120} className="input mt-1" placeholder="e.g. Priya Sharma" />
        </label>
        {kind === 'profile'
          ? (
            <label className="block">
              <span className="label">LinkedIn link <span className="font-normal text-ink-soft">(optional)</span></span>
              <input name="profile_url" maxLength={500} className="input mt-1" placeholder="linkedin.com/in/…" inputMode="url" />
            </label>
          )
          : (
            <label className="block">
              <span className="label">Followers <span className="font-normal text-ink-soft">(optional)</span></span>
              <input name="followers" className="input mt-1" placeholder="e.g. 4,200" inputMode="numeric" />
            </label>
          )}
      </div>
      <label className="block">
        <span className="label">{kind === 'profile' ? 'Their profile' : 'Their post analytics'}</span>
        <textarea name="input" required minLength={40} maxLength={MAX_AUDIT_INPUT} rows={10} className="input mt-1 font-mono text-[13px]" />
        <span className="hint">{kind === 'profile' ? PROFILE_HINT : POSTS_HINT}</span>
      </label>
      {kind === 'profile' && (
        <div className="space-y-3 rounded-xl border border-line p-3">
          <p className="text-sm text-ink-soft">Pasted text can’t show pictures. A quick look at the profile tells us:</p>
          <Choice label="Banner" value={banner} onChange={setBanner} options={[['custom', 'Custom'], ['default', 'Default / none'], ['unsure', 'Not sure']] as const} />
          <Choice label="Photo" value={photo} onChange={setPhoto} options={[['good', 'Clear face, recent'], ['weak', 'Small / old / busy'], ['none', 'No photo'], ['unsure', 'Not sure']] as const} />
          <Choice label="Featured section" value={featured} onChange={setFeatured} options={[['yes', 'Has items'], ['empty', 'Empty'], ['unsure', 'Not sure']] as const} />
        </div>
      )}
      {error && <p role="alert" className="field-error">{error}</p>}
      <button className="btn-primary" disabled={busy}>
        {busy ? (kind === 'profile' ? 'Scoring…' : 'Reading the posts…') : (kind === 'profile' ? 'Score this profile' : 'Audit these posts')}
      </button>
    </form>
  )
}

/** Step 2 (rewrites / findings): starts by itself when an unfinished audit opens. */
export function FinishAudit({ id, kind }: { id: string; kind: AuditKind }) {
  const [refreshing, refresh] = useRefresh()
  const [state, setState] = useState<'working' | 'error'>('working')
  const [error, setError] = useState<string | null>(null)
  const started = useRef(false)

  async function run() {
    setState('working')
    setError(null)
    const res = await api(`/api/audits/${id}/finish`, 'POST', {}, { timeoutMs: AI_TIMEOUT_MS })
    if (!res.ok) { setState('error'); setError(res.message); return }
    refresh()
  }
  useEffect(() => {
    if (started.current) return
    started.current = true
    void run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const what = kind === 'profile' ? 'the fixes' : 'what the numbers say'
  if (state === 'working' || refreshing) {
    return <p role="status" className="card animate-pulse text-sm text-ink-soft">✦ Writing {what}… this takes 10–20 seconds.</p>
  }
  return (
    <div role="alert" className="card space-y-2 text-sm">
      <p>Couldn’t write {what}: {error}</p>
      <button type="button" className="btn-secondary btn-sm" onClick={() => void run()}>Try again</button>
    </div>
  )
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  async function copy() {
    try { await navigator.clipboard.writeText(text); toast('Copied') } catch { toast('Couldn’t copy', 'error') }
  }
  return <button type="button" className="btn-ghost btn-sm" onClick={() => void copy()}>{label}</button>
}

export function DeleteAudit({ id, back }: { id: string; back: string }) {
  const router = useRouter()
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  async function del() {
    setBusy(true)
    const res = await api(`/api/audits/${id}`, 'DELETE')
    setBusy(false)
    if (!res.ok) { toast(res.message, 'error'); return }
    toast('Audit deleted')
    router.push(back)
  }
  if (!sure) return <button type="button" className="btn-ghost btn-sm text-danger" onClick={() => setSure(true)}>Delete</button>
  return (
    <span className="inline-flex items-center gap-2 text-sm">
      Delete this audit?
      <button type="button" className="btn-danger btn-sm" disabled={busy} onClick={() => void del()}>{busy ? 'Deleting…' : 'Delete'}</button>
      <button type="button" className="btn-ghost btn-sm" onClick={() => setSure(false)}>Keep</button>
    </span>
  )
}
