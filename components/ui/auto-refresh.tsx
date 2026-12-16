// Safety-net polling for pages where people wait on each other (e.g. Help):
// re-fetch while the page is visible, in case a realtime event was missed.
// Polls faster while something matching `fastWhen` is on screen (an open
// conversation).  Tags: FR-009
'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

export function AutoRefresh({ seconds, fastSeconds, fastWhen }: { seconds: number; fastSeconds?: number; fastWhen?: string }) {
  const router = useRouter()
  useEffect(() => {
    let last = Date.now()
    const id = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      const fast = fastSeconds && fastWhen && document.querySelector(fastWhen)
      if (Date.now() - last >= (fast ? fastSeconds : seconds) * 1000) {
        last = Date.now()
        router.refresh()
      }
    }, 1000)
    return () => clearInterval(id)
  }, [seconds, fastSeconds, fastWhen, router])
  return null
}
