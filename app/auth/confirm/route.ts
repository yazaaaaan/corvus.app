// Email-link confirmation for SSR (Supabase "token_hash" pattern). Email
// templates point here: {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email
// Works across devices (no PKCE verifier needed) and is single-use/expiring.
// Tags: FR-001 SEC-AUTHN
import { NextResponse, type NextRequest } from 'next/server'
import type { EmailOtpType } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/validation/schemas'
import { appOrigin } from '@/lib/server-env'

const ALLOWED: EmailOtpType[] = ['email', 'magiclink', 'invite', 'recovery', 'email_change']

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const tokenHash = url.searchParams.get('token_hash')
  const type = url.searchParams.get('type') as EmailOtpType | null
  const next = safeNextPath(url.searchParams.get('next'))
  if (tokenHash && type && ALLOWED.includes(type) && tokenHash.length <= 256) {
    const supabase = await createClient()
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
    if (!error) return NextResponse.redirect(new URL(type === 'invite' ? '/onboarding' : next, appOrigin()))
  }
  return NextResponse.redirect(new URL('/login?error=link', appOrigin()))
}
