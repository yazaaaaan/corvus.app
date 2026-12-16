// Magic-link / invite callback: exchange the PKCE code for a session cookie.
// `next` is restricted to same-site relative paths (open-redirect guard).
// Tags: FR-001 SEC-AUTHN
import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/validation/schemas'
import { appOrigin } from '@/lib/server-env'

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const code = url.searchParams.get('code')
  const next = safeNextPath(url.searchParams.get('next'))
  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) return NextResponse.redirect(new URL(next, appOrigin()))
    return NextResponse.redirect(new URL('/login?error=link', appOrigin()))
  }
  // No code: links sent from the server carry the session in the fragment
  // (#access_token=…), which only the browser can read. The fragment survives
  // this redirect; /auth/finish signs in or reports the link as invalid.
  const finish = new URL('/auth/finish', appOrigin())
  finish.searchParams.set('next', next)
  return NextResponse.redirect(finish)
}
