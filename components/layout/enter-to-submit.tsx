// Enter submits from any multi-line box; Shift+Enter adds a new line.
// Goes through form.requestSubmit(), so required fields and each form's own
// submit handler still run. Skipped while an IME is composing and on touch
// keyboards (no Shift key there, so Enter keeps adding lines).
// Tags: UX-KEYBOARD
'use client'
import { useEffect } from 'react'

export function EnterToSubmit() {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
      const el = e.target
      if (!(el instanceof HTMLTextAreaElement) || !el.form) return
      if (window.matchMedia('(pointer: coarse)').matches) return
      e.preventDefault()
      el.form.requestSubmit()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
  return null
}
