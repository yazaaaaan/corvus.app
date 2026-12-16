// Browser client: used only for auth (magic link), realtime subscriptions and
// direct-to-bucket uploads. It holds no privileges beyond the user's own JWT.
// Tags: FR-001 FR-009 FR-014
'use client'
import { createBrowserClient } from '@supabase/ssr'
import { publicEnv } from '@/lib/env'

let client: ReturnType<typeof createBrowserClient> | undefined

export function getBrowserClient() {
  client ??= createBrowserClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  return client
}
