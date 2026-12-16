// Sign up: a new company's founder starts here. A confirmation email opens
// "Create your company". The company starts a 30-day free trial with AI on.
// Tags: FR-001
import type { Metadata } from 'next'
import Link from 'next/link'
import { SignupForm } from './signup-form'
import { AuthShell } from '@/components/layout/auth-shell'

export const metadata: Metadata = { title: 'Create your company' }

export default function SignupPage() {
  return (
    <AuthShell title="Create your company" intro="Free for 30 days, no card needed. We'll email you a link to finish setting up.">
      <SignupForm />
      <p className="hint mt-4">By creating a company you agree to the <Link className="link" href="/terms">terms</Link> and <Link className="link" href="/privacy">privacy policy</Link>.</p>
      <p className="muted mt-8 border-t border-line pt-5">Already on a team? <Link className="link" href="/login">Sign in</Link></p>
    </AuthShell>
  )
}
