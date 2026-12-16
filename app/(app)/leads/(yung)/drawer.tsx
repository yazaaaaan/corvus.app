'use client'
// Side drawer for a lead's details. Opens as a modal <dialog> (focus trap +
// Esc); closing goes back to the list URL.  Tags: LEADS UX-A11Y
import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'

export function Drawer({ title, closeHref, children }: { title: string; closeHref: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const router = useRouter()
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="sheet sm:mr-0 sm:ml-auto sm:h-dvh sm:max-h-dvh sm:w-[min(36rem,100vw)] sm:rounded-none sm:rounded-l-xl"
      onClose={() => router.push(closeHref, { scroll: false })}
      onClick={(e) => { if (e.target === e.currentTarget) ref.current?.close() }}
    >
      <div className="p-4 sm:p-5">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 className="h2">{title}</h2>
          <button type="button" className="btn-ghost btn-sm" onClick={() => ref.current?.close()}>Close</button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
