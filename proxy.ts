// Runs before every page/API request:
//  * per-request CSP nonce (strict-dynamic) + security headers   [SEC-HEADERS SEC-XSS]
//  * Supabase session refresh (rotating cookies)                  [FR-001]
//  * optimistic redirect of anonymous users to /login             [FR-001]
// Authorization is NOT decided here — it is enforced by RLS/RPCs (PRD §3.2).
import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'

const PUBLIC_PATHS = ['/welcome', '/login', '/signup', '/api/auth/signup', '/join', '/api/auth/join', '/pricing', '/terms', '/privacy', '/refunds', '/api/billing/webhook', '/auth/callback', '/auth/confirm', '/auth/finish','/api/cron/', '/api/auth/link', '/api/notifications/deliver', '/api/push/shown']

function buildCsp(nonce: string) {
  const isDev = process.env.NODE_ENV === 'development'
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const supabaseWs = supabase.replace(/^https:/, 'wss:')
  return [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self'${isDev ? " 'unsafe-inline'" : ` 'nonce-${nonce}'`}`,
    `img-src 'self' blob: data: ${supabase}`, // signed URLs for Content images (private bucket)
    `font-src 'self'`,
    `connect-src 'self' ${supabase} ${supabaseWs}`,
    `worker-src 'self'`, // public/sw.js (notification clicks); 'strict-dynamic' would otherwise block it
    `manifest-src 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    ...(isDev ? [] : [`upgrade-insecure-requests`]),
  ].join('; ')
}

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const csp = buildCsp(nonce)
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', csp)

  let response = NextResponse.next({ request: { headers: requestHeaders } })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet, headers) => {
          toSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request: { headers: requestHeaders } })
          toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
          Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v))
        },
      },
    },
  )

  // getClaims() verifies the JWT signature against the project's asymmetric
  // signing keys (JWKS, cached) — no auth-server round trip per request — and
  // refreshes the session when it is about to expire.
  const { data } = await supabase.auth.getClaims()
  const user = data?.claims.sub ? data.claims : null
  const path = request.nextUrl.pathname
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(p))

  if (!user && !isPublic) {
    if (path.startsWith('/api/')) {
      return NextResponse.json({ error: { code: 'unauthenticated', message: 'Sign in required' } }, { status: 401 })
    }
    const url = request.nextUrl.clone()
    url.pathname = path === '/' ? '/welcome' : '/login'
    url.search = ''
    if (path !== '/') url.searchParams.set('next', path)
    return NextResponse.redirect(url)
  }

  response.headers.set('Content-Security-Policy', csp)
  return response
}

export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico|robots.txt|sw.js|icons/|brand/|manifest.webmanifest).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
}
