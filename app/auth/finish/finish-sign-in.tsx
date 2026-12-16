'use client'
// Reads the tokens from the fragment, wipes them from the address bar and
// history first, then stores the session. setSession checks the access token
// with Supabase Auth, so a forged fragment does not sign anyone in.
// Tags: FR-001 SEC-AUTHN
import { useEffect } from 'react'
import { getBrowserClient } from '@/lib/supabase/browser'

export function FinishSignIn({ next }: { next: string }) {
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1))
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    const access_token = params.get('access_token')
    const refresh_token = params.get('refresh_token')
    if (!access_token || !refresh_token || params.get('error')) {
      window.location.replace('/login?error=link')
      return
    }
    void (async () => {
      const { error } = await getBrowserClient().auth.setSession({ access_token, refresh_token })
      window.location.replace(error ? '/login?error=link' : params.get('type') === 'invite' ? '/onboarding' : next)
    })()
  }, [next])
  return null
}
