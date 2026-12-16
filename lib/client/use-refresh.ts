// Re-fetch the page's data after a change, and know when the new data is on
// screen. router.refresh() returns at once while the server re-renders in the
// background; inside a transition, `refreshing` stays true until it lands, so
// a button can stay "busy" instead of looking done (and clickable) while the
// old data is still showing.  Tags: UX-STATES
'use client'
import { useCallback, useTransition } from 'react'
import { useRouter } from 'next/navigation'

export function useRefresh() {
  const router = useRouter()
  const [refreshing, start] = useTransition()
  const refresh = useCallback(() => start(() => router.refresh()), [router])
  return [refreshing, refresh] as const
}
