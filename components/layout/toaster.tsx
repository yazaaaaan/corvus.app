'use client'
// Shows toast() confirmations: one at a time, gone after a couple of seconds,
// announced to screen readers. Bottom centre on desktop; under the header on
// phones so it never covers notification pop-ups or the tab bar.
// Tags: UX-STATES UX-A11Y
import { useEffect, useRef, useState } from 'react'
import { TOAST_EVENT, type ToastEvent } from '@/lib/client/toast'

export function Toaster() {
  const [current, setCurrent] = useState<(ToastEvent & { key: number }) | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    function onToast(e: Event) {
      const { message, tone } = (e as CustomEvent<ToastEvent>).detail
      clearTimeout(timer.current)
      setCurrent({ message, tone, key: Date.now() })
      timer.current = setTimeout(() => setCurrent(null), tone === 'error' ? 4000 : 2200)
    }
    window.addEventListener(TOAST_EVENT, onToast)
    return () => { window.removeEventListener(TOAST_EVENT, onToast); clearTimeout(timer.current) }
  }, [])

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 top-[calc(4.5rem+env(safe-area-inset-top))] z-[60] flex justify-center md:top-auto md:bottom-5"
    >
      {current && (
        <p
          key={current.key}
          role={current.tone === 'error' ? 'alert' : 'status'}
          className={`rise-in max-w-md rounded-xl px-4 py-2.5 text-center text-sm font-semibold shadow-lg ${current.tone === 'error' ? 'bg-danger text-white dark:text-canvas' : 'bg-ink text-surface'}`}
        >
          {current.message}
        </p>
      )}
    </div>
  )
}
