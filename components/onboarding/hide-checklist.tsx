'use client'
// Lets an admin hide the setup checklist on this device (a convenience only).
import { useEffect, useState } from 'react'

export function HideChecklist({ organizationId, children }: { organizationId: string; children: React.ReactNode }) {
  const key = `ot:setup-hidden:${organizationId}`
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    try { setHidden(localStorage.getItem(key) === '1') } catch { /* private mode: keep showing */ }
  }, [key])
  if (hidden) return null
  return (
    <div className="relative">
      {children}
      <button type="button" className="btn-ghost btn-sm absolute top-3 right-3 hidden sm:inline-flex"
        onClick={() => { try { localStorage.setItem(key, '1') } catch { /* ignore */ } setHidden(true) }}>
        Hide
      </button>
    </div>
  )
}
