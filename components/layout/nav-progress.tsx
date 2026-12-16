// A thin bar along the top while the next page loads. Every page is rendered
// fresh on the server, which can take a moment; without this a click on a
// link looked like nothing happened until the new page appeared.
// Shows on a plain left-click of any same-site link to a different page (or a
// page change started from code via showNavProgress), and
// hides as soon as the address changes (the new page is on screen) or after
// 15 s at most.  Tags: UX-STATES
'use client'
import { useEffect, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { NAV_START_EVENT } from '@/lib/client/nav'

const MAX_MS = 15_000

export function NavProgress() {
  const path = usePathname()
  const search = useSearchParams()
  const [loading, setLoading] = useState(false)

  // The new page is showing.
  useEffect(() => { setLoading(false) }, [path, search])

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
      const url = new URL(a.href, location.href)
      if (url.origin !== location.origin) return
      if (url.pathname === location.pathname && url.search === location.search) return // same page / #hash
      setLoading(true)
    }
    const onStart = () => setLoading(true) // page changes started from code (showNavProgress)
    document.addEventListener('click', onClick)
    window.addEventListener(NAV_START_EVENT, onStart)
    return () => { document.removeEventListener('click', onClick); window.removeEventListener(NAV_START_EVENT, onStart) }
  }, [])

  useEffect(() => {
    if (!loading) return
    const t = setTimeout(() => setLoading(false), MAX_MS)
    return () => clearTimeout(t)
  }, [loading])

  return loading ? <div className="nav-progress" role="progressbar" aria-label="Loading page" /> : null
}
