// Per-request Supabase client bound to the signed-in user's session cookies.
// All reads/writes made through it are subject to RLS + RPC authorization.
// Tags: FR-001 SEC-AUTHN
import 'server-only'
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { publicEnv } from '@/lib/env'

export async function createClient() {
  const cookieStore = await cookies()
  return createServerClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        } catch {
          // Called from a Server Component (read-only cookies); proxy.ts refreshes sessions.
        }
      },
    },
  })
}
