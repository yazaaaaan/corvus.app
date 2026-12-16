// Service-role client. SERVER-ONLY: bypasses RLS, so it is used exclusively for
// (a) the background notification worker and (b) sending auth invite emails
// AFTER the database has authorized the inviting admin.
// Tags: SEC-SECRETS FR-002 FR-015
import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { publicEnv } from '@/lib/env'
import { serverEnv } from '@/lib/server-env'

export function createAdminClient() {
  const key = serverEnv().SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured')
  return createClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}
