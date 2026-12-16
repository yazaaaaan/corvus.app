'use client'
// Sign in with email + password (no email needed), request a one-time link, or
// reset a forgotten password with a 6-digit code sent by email.
// Tags: FR-001 SEC-AUTHN
//  * Sign-ups are disabled; links are sent by /api/auth/link only to members and
//    invited people. Others are told plainly that they're not on the team
//    (product decision — rate-limited server-side).
//  * Passwords are verified and stored (bcrypt) by Supabase Auth, never by this app;
//    Supabase rate-limits sign-in attempts per IP.
import { useState } from 'react'
import { getBrowserClient } from '@/lib/supabase/browser'
import { passwordSchema } from '@/lib/validation/schemas'
import { Notice } from '@/components/ui/states'

type Mode = 'password' | 'link' | 'reset'
type LinkReply = { status: 'sent' | 'code_sent' | 'member' | 'invited' | 'not_invited' | 'invite_expired' | 'deactivated' | 'rate_limited' | 'error'; title?: string; message?: string }

async function askServer(email: string, extra: Record<string, unknown>): Promise<LinkReply> {
  try {
    const res = await fetch('/api/auth/link', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, ...extra }),
    })
    return (await res.json()) as LinkReply
  } catch {
    return { status: 'error', message: 'Network error — check your connection and try again.' }
  }
}

export function LoginForm({ next, linkError }: { next: string; linkError: boolean }) {
  const [mode, setMode] = useState<Mode>('password')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle')
  const [error, setError] = useState<string | null>(linkError ? 'That sign-in link is invalid or expired. Request a new one or use your password.' : null)
  const [denied, setDenied] = useState<{ title: string; message: string } | null>(null)
  const [codeSent, setCodeSent] = useState(false)

  async function signInWithPassword(e: React.FormEvent) {
    e.preventDefault()
    setState('busy')
    setError(null)
    const { error } = await getBrowserClient().auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
    if (error) {
      setState('idle')
      setPassword('')
      if (error.status === 429) return setError('Too many attempts. Wait a few minutes and try again.')
      // Say plainly when the address isn't on the team, instead of a vague error.
      const check = await askServer(email.trim().toLowerCase(), { check_only: true })
      if (check.status === 'not_invited' || check.status === 'invite_expired' || check.status === 'deactivated') return setDenied({ title: check.title ?? 'Not part of the team', message: check.message ?? '' })
      setError('Email or password is incorrect. No password yet? Use “Email me a sign-in link”.')
      return
    }
    window.location.assign(next)
  }

  async function sendLink(e: React.FormEvent) {
    e.preventDefault()
    setState('busy')
    setError(null)
    setDenied(null)
    const r = await askServer(email.trim().toLowerCase(), { next })
    if (r.status === 'sent') return setState('sent')
    setState('idle')
    if (r.status === 'not_invited' || r.status === 'invite_expired' || r.status === 'deactivated') return setDenied({ title: r.title ?? 'Not part of the team', message: r.message ?? '' })
    setError(r.message ?? 'We couldn’t send the link right now. Try again in a minute.')
  }

  async function requestCode(e: React.FormEvent) {
    e.preventDefault()
    setState('busy')
    setError(null)
    setDenied(null)
    const r = await askServer(email.trim().toLowerCase(), { next, reset: true })
    if (r.status === 'code_sent') { setState('idle'); return setCodeSent(true) }
    if (r.status === 'sent') return setState('sent')
    setState('idle')
    if (r.status === 'not_invited' || r.status === 'invite_expired' || r.status === 'deactivated') return setDenied({ title: r.title ?? 'Not part of the team', message: r.message ?? '' })
    setError(r.message ?? 'We couldn’t send the code right now. Try again in a minute.')
  }

  async function setNewPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    const code = String(fd.get('code') ?? '').replace(/\s/g, '')
    const newPassword = String(fd.get('new-password') ?? '')
    const addr = email.trim().toLowerCase()
    if (!/^\d{6,10}$/.test(code)) return setError('Enter the code from the email.')
    const parsed = passwordSchema.safeParse(newPassword)
    if (!parsed.success) return setError(parsed.error.issues[0]!.message)
    if (newPassword !== String(fd.get('confirm') ?? '')) return setError('The two passwords don’t match.')
    if (newPassword.toLowerCase().includes(addr.split('@')[0]!)) return setError('Don’t include your email name in the password.')
    setState('busy')
    setError(null)
    const supabase = getBrowserClient()
    const { error: codeError } = await supabase.auth.verifyOtp({ email: addr, token: code, type: 'email' })
    if (codeError) {
      setState('idle')
      return setError('That code is wrong or has expired. Check the email, or request a new code.')
    }
    const { error: pwError } = await supabase.auth.updateUser({ password: newPassword })
    // Signed in either way; if the password wasn't accepted, finish in Settings.
    window.location.assign(pwError ? '/settings?reset=1' : next)
  }

  if (state === 'sent') {
    return (
      <div className="space-y-3">
        <Notice tone="success">
          A sign-in link is on its way to <strong>{email}</strong>. Check your inbox. It works once and expires shortly.
        </Notice>
        <button type="button" className="btn-ghost w-full" onClick={() => setState('idle')}>Use a different email</button>
        <p className="hint">Tip: after signing in, set a password under <strong>Settings</strong> so you won’t need email links next time.</p>
      </div>
    )
  }

  const emailField = (
    <div>
      <label htmlFor="email" className="label">Work email</label>
      <input id="email" type="email" required autoComplete="username" maxLength={320} className="input" value={email} onChange={(e) => { setEmail(e.target.value); setDenied(null) }} />
    </div>
  )

  return (
    <div className="card space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {denied && (
        <div role="alert" className="tone-warn rounded-lg border px-3 py-2.5 text-sm">
          <p className="font-semibold">{denied.title}</p>
          <p className="mt-0.5">{denied.message}</p>
        </div>
      )}
      {mode === 'password' ? (
        <form onSubmit={signInWithPassword} className="space-y-4">
          {emailField}
          <div>
            <label htmlFor="password" className="label">Password</label>
            <input id="password" type="password" required autoComplete="current-password" maxLength={72} className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <button className="btn-primary w-full" disabled={state === 'busy'} aria-busy={state === 'busy'}>
            {state === 'busy' ? 'Signing in…' : 'Sign in'}
          </button>
          <button type="button" className="btn-ghost w-full" onClick={() => { setMode('reset'); setError(null) }}>
            Forgot password?
          </button>
          <button type="button" className="btn-ghost w-full" onClick={() => { setMode('link'); setError(null) }}>
            Email me a sign-in link instead
          </button>
        </form>
      ) : mode === 'reset' ? (
        codeSent ? (
          <form onSubmit={setNewPassword} className="space-y-4">
            <Notice tone="success">We emailed a code to <strong>{email}</strong>. It expires in 15 minutes.</Notice>
            <div>
              <label htmlFor="code" className="label">Code from the email</label>
              <input id="code" name="code" required inputMode="numeric" autoComplete="one-time-code" maxLength={12} className="input tracking-widest" />
            </div>
            <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
            <div>
              <label htmlFor="new-password" className="label">New password</label>
              <input id="new-password" name="new-password" type="password" required autoComplete="new-password" maxLength={72} className="input" />
            </div>
            <div>
              <label htmlFor="confirm" className="label">Repeat new password</label>
              <input id="confirm" name="confirm" type="password" required autoComplete="new-password" maxLength={72} className="input" />
            </div>
            <button className="btn-primary w-full" disabled={state === 'busy'} aria-busy={state === 'busy'}>
              {state === 'busy' ? 'Saving…' : 'Set password and sign in'}
            </button>
            <button type="button" className="btn-ghost w-full" onClick={() => { setCodeSent(false); setError(null) }}>
              Send a new code
            </button>
          </form>
        ) : (
          <form onSubmit={requestCode} className="space-y-4">
            {emailField}
            <button className="btn-primary w-full" disabled={state === 'busy'} aria-busy={state === 'busy'}>
              {state === 'busy' ? 'Sending…' : 'Email me a code'}
            </button>
            <button type="button" className="btn-ghost w-full" onClick={() => { setMode('password'); setError(null) }}>
              Back to sign in
            </button>
          </form>
        )
      ) : (
        <form onSubmit={sendLink} className="space-y-4">
          {emailField}
          <button className="btn-primary w-full" disabled={state === 'busy'} aria-busy={state === 'busy'}>
            {state === 'busy' ? 'Sending…' : 'Send sign-in link'}
          </button>
          <p className="hint">Use this the first time you sign in, then set a password in Settings.</p>
          <button type="button" className="btn-ghost w-full" onClick={() => { setMode('password'); setError(null) }}>
            Sign in with password instead
          </button>
        </form>
      )}
      <p className="hint">New here? Start a free 30-day trial below, no card needed.</p>
    </div>
  )
}
