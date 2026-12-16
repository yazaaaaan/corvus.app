// Request access (/join): anyone can ask to join; the team owner approves on the Team
// page and the person then gets a sign-in email.  Tags: FR-001
import type { Metadata } from 'next'
import Link from 'next/link'
import { JoinForm } from './join-form'
import { AuthShell } from '@/components/layout/auth-shell'

export const metadata: Metadata = { title: 'Request access' }

export default function JoinPage() {
  return (
    <AuthShell title="Request access" intro="Ask to join the Atmors team. Once your request is approved, we’ll email you a link to sign in.">
      <JoinForm />
      <p className="hint mt-4">By asking to join you agree to the <Link className="link" href="/terms">terms</Link> and <Link className="link" href="/privacy">privacy policy</Link>.</p>
      <p className="muted mt-8 border-t border-line pt-5">Already on the team? <Link className="link" href="/login">Sign in</Link></p>
    </AuthShell>
  )
}
