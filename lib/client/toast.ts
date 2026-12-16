// Short confirmation pop-ups ("Task approved", "Saved Kinza"). Call toast()
// from any client component; <Toaster /> in the root layout shows them.
// Tags: UX-STATES
'use client'

export type ToastTone = 'success' | 'error'
export type ToastEvent = { message: string; tone: ToastTone }

export const TOAST_EVENT = 'app:toast'

export function toast(message: string, tone: ToastTone = 'success') {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<ToastEvent>(TOAST_EVENT, { detail: { message, tone } }))
}
