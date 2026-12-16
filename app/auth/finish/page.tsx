// Finishes email-link sign-ins whose tokens arrive in the URL fragment
// (#access_token=…). Links sent from the server use Supabase's implicit flow,
// and the fragment never reaches /auth/callback, which forwards here instead
// (browsers keep the fragment across redirects).  Tags: FR-001 SEC-AUTHN
import type { Metadata } from 'next'
import { FinishSignIn } from './finish-sign-in'
import { safeNextPath } from '@/lib/validation/schemas'

export const metadata: Metadata = { title: 'Signing in' }

export default async function FinishPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4">
      <p className="muted" role="status">Signing you in…</p>
      <FinishSignIn next={safeNextPath(sp.next)} />
    </main>
  )
}
