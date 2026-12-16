// POST /auth/signout — same-origin form post; revokes the session.  Tags: FR-001
import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isSameOrigin } from '@/lib/api/origin'
import { appOrigin, serverEnv } from '@/lib/server-env'

export async function POST(req: NextRequest) {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  if (!isSameOrigin(req.headers.get('origin'), req.headers.get('sec-fetch-site'), serverEnv().APP_URL, host)) {
    return new NextResponse('Forbidden', { status: 403 })
  }
  const supabase = await createClient()
  await supabase.auth.signOut()
  return NextResponse.redirect(new URL('/login', appOrigin()), { status: 303 })
}
