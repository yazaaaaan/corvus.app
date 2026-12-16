// Show the page-load bar (NavProgress) for a page change started from code,
// e.g. a date picker or a pop-up's "Open". Link clicks show it on their own.
// Tags: UX-STATES
'use client'

export const NAV_START_EVENT = 'ops:nav-start'

export function showNavProgress() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NAV_START_EVENT))
}
