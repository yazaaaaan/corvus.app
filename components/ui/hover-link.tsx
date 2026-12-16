// A Link that loads the next page only once someone means to open it: the
// pointer rests on it (HOVER_MS), a finger touches it or it gets keyboard
// focus. Not as soon as it scrolls into view: pages with many links (Scout's
// tabs, the main nav) otherwise re-render every linked page on the server
// after each refresh, which was most of the app's server usage.
// On intent it loads the WHOLE page (prefetch true), so the click shows it at
// once and costs no second request; a partial prefetch would still need one
// more server render on click. Sweeping the mouse across the menu loads
// nothing: the pointer has to stay HOVER_MS. Pages stay cached in the browser
// for staleTimes (next.config.ts); live updates and actions clear them.
// Pattern from the Next.js docs ("prefetch only on hover").
'use client'
import Link from 'next/link'
import { useEffect, useRef, useState, type ComponentProps } from 'react'

const HOVER_MS = 80

export function HoverLink({ onMouseEnter, onMouseLeave, onTouchStart, onFocus, ...props }: Omit<ComponentProps<typeof Link>, 'prefetch'>) {
  const [active, setActive] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  return (
    <Link
      {...props}
      prefetch={active}
      onMouseEnter={(e) => {
        if (!active && !timer.current) timer.current = setTimeout(() => { timer.current = null; setActive(true) }, HOVER_MS)
        onMouseEnter?.(e)
      }}
      onMouseLeave={(e) => {
        if (timer.current) { clearTimeout(timer.current); timer.current = null }
        onMouseLeave?.(e)
      }}
      onTouchStart={(e) => { setActive(true); onTouchStart?.(e) }}
      onFocus={(e) => { setActive(true); onFocus?.(e) }}
    />
  )
}
