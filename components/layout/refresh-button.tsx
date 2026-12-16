// Reload the current page's data. Installed desktop apps have no browser
// reload button, so the header carries one (computers only).  Tags: UX-RESPONSIVE
'use client'
import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { IconRefresh } from '@/components/ui/icons'

export function RefreshButton({ className = '' }: { className?: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  return (
    <button
      type="button"
      className={className}
      onClick={() => start(() => router.refresh())}
      disabled={pending}
      aria-label="Refresh"
      title="Refresh"
    >
      <IconRefresh className={`size-4 ${pending ? 'motion-safe:animate-spin' : ''}`} />
    </button>
  )
}
