'use client'
// Tags: FR-001
import { useState } from 'react'
import Link from 'next/link'
import { Notice } from '@/components/ui/states'

type Reply = { status: 'requested' | 'exists' | 'rate_limited' | 'error'; message?: string }

export function JoinForm() {
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle')
  const [email, setEmail] = useState('')
  const [error, setError] = useState<{ text: string; signIn?: boolean } | null>(null)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    setState('busy')
    setError(null)
    let r: Reply
    try {
      const res = await fetch('/api/auth/join', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: fd.get('full_name'), email: String(fd.get('email') ?? '').trim().toLowerCase(), note: String(fd.get('note') ?? '') }),
      })
      r = (await res.json()) as Reply
    } catch {
      r = { status: 'error', message: 'Network error — check your connection and try again.' }
    }
    if (r.status === 'requested') return setState('sent')
    setState('idle')
    setError({ text: r.message ?? 'Something went wrong. Try again.', signIn: r.status === 'exists' })
  }

  if (state === 'sent') {
    return (
      <Notice tone="success">
        Request sent. Once it’s approved, we’ll email <strong>{email}</strong> a link to sign in. Check spam too.
      </Notice>
    )
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label htmlFor="full_name" className="label">Your name</label>
        <input id="full_name" name="full_name" required maxLength={120} autoComplete="name" className="input" />
      </div>
      <div>
        <label htmlFor="email" className="label">Email</label>
        <input id="email" name="email" type="email" required maxLength={320} autoComplete="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div>
        <label htmlFor="note" className="label">Note <span className="muted font-normal">(optional)</span></label>
        <textarea id="note" name="note" maxLength={500} rows={3} className="input" placeholder="Who you are, or what you’ll work on" />
      </div>
      {error && (
        <Notice tone="error">
          {error.text} {error.signIn && <Link className="link" href="/login">Go to sign in</Link>}
        </Notice>
      )}
      <button className="btn-primary w-full" disabled={state === 'busy'} aria-busy={state === 'busy'}>
        {state === 'busy' ? 'Sending…' : 'Request access'}
      </button>
    </form>
  )
}
