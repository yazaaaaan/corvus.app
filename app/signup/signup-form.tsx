'use client'
// Tags: FR-001
import { useState } from 'react'
import Link from 'next/link'
import { Notice } from '@/components/ui/states'

type Reply = { status: 'sent' | 'exists' | 'rate_limited' | 'error'; message?: string }

export function SignupForm() {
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
      const res = await fetch('/api/auth/signup', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: fd.get('full_name'), email: String(fd.get('email') ?? '').trim().toLowerCase(), company_name: fd.get('company_name') }),
      })
      r = (await res.json()) as Reply
    } catch {
      r = { status: 'error', message: 'Network error — check your connection and try again.' }
    }
    if (r.status === 'sent') return setState('sent')
    setState('idle')
    setError({ text: r.message ?? 'Something went wrong. Try again.', signIn: r.status === 'exists' })
  }

  if (state === 'sent') {
    return (
      <Notice tone="success">
        Check <strong>{email}</strong>. Open the link in the email to create your company. It can take a minute to arrive; check spam too.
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
        <label htmlFor="email" className="label">Work email</label>
        <input id="email" name="email" type="email" required maxLength={320} autoComplete="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div>
        <label htmlFor="company_name" className="label">Company name</label>
        <input id="company_name" name="company_name" required maxLength={120} autoComplete="organization" className="input" />
      </div>
      {error && (
        <Notice tone="error">
          {error.text} {error.signIn && <Link className="link" href="/login">Go to sign in</Link>}
        </Notice>
      )}
      <button className="btn-primary w-full" disabled={state === 'busy'} aria-busy={state === 'busy'}>
        {state === 'busy' ? 'Sending…' : 'Email me a link to get started'}
      </button>
    </form>
  )
}
