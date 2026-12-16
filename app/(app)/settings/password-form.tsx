'use client'
// Set or change the signed-in user's password via Supabase Auth (stored as a
// bcrypt hash by Supabase; never sent to or stored by this app's API).
// Tags: SEC-AUTHN FR-001
import { useState } from 'react'
import { getBrowserClient } from '@/lib/supabase/browser'
import { passwordSchema } from '@/lib/validation/schemas'
import { Notice } from '@/components/ui/states'

export function PasswordForm({ email, prompt }: { email: string; prompt: 'welcome' | 'reset' | null }) {
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form)
    const password = String(fd.get('password') ?? '')
    const confirm = String(fd.get('confirm') ?? '')
    const parsed = passwordSchema.safeParse(password)
    if (!parsed.success) return setMsg({ tone: 'error', text: parsed.error.issues[0]!.message })
    if (password !== confirm) return setMsg({ tone: 'error', text: 'The two passwords don’t match.' })
    if (password.toLowerCase().includes(email.split('@')[0]!.toLowerCase())) {
      return setMsg({ tone: 'error', text: 'Don’t include your email name in the password.' })
    }
    setBusy(true)
    const { error } = await getBrowserClient().auth.updateUser({ password })
    setBusy(false)
    if (error) {
      const text = /reauth|recent/i.test(error.message)
        ? 'For security, sign out, sign back in with an email link, then set your password right away.'
        : /weak|short|pwned|leak/i.test(error.message)
          ? 'That password is too weak or appears in known data breaches. Choose a different one.'
          : /same|different/i.test(error.message)
            ? 'That’s already your password.'
            : 'Couldn’t save the password. Try again in a minute.'
      return setMsg({ tone: 'error', text })
    }
    form.reset()
    setMsg({ tone: 'success', text: 'Password saved. Next time, sign in with your email and this password — no email link needed.' })
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      {prompt === 'welcome' && (
        <Notice tone="info">Welcome! Set a password now so you can sign in without waiting for an email next time.</Notice>
      )}
      {prompt === 'reset' && <Notice tone="info">You’re signed in. Set a new password below.</Notice>}
      {/* Hidden username helps password managers save the right account. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <div>
        <label htmlFor="pw-new" className="label">New password</label>
        <input id="pw-new" name="password" type="password" required minLength={10} maxLength={72} autoComplete="new-password" className="input" />
        <p className="hint">At least 10 characters. A short phrase of a few words works well. Use a password manager if you can.</p>
      </div>
      <div>
        <label htmlFor="pw-confirm" className="label">Confirm password</label>
        <input id="pw-confirm" name="confirm" type="password" required minLength={10} maxLength={72} autoComplete="new-password" className="input" />
      </div>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <button className="btn-primary" disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : 'Save password'}</button>
    </form>
  )
}
