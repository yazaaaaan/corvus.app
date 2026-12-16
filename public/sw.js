// Minimal service worker: shows Web Push notifications (also when the app is
// closed), lets the open app show system notifications (required on Android
// Chrome) and focuses/opens the app when one is clicked.
// It does not cache anything or intercept network requests.
// Tags: FR-008 (PRD §13 browser notifications)
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = {} }
  const title = typeof data.title === 'string' && data.title ? data.title : 'Atmors Ops'
  const tag = typeof data.tag === 'string' ? data.tag : undefined
  const receipt = typeof data.receipt === 'string' ? data.receipt : undefined
  event.waitUntil(
    showAndAck(title, tag, receipt, {
      body: typeof data.body === 'string' ? data.body : '',
      // Same tag as the in-app/system pop-up for this notification → shown once.
      tag,
      data: { url: typeof data.url === 'string' ? data.url : '/notifications' },
      icon: '/icons/192.png',
      badge: '/icons/badge.png', // monochrome + transparent, for the Android status bar
      requireInteraction: data.sticky === true, // team meetings stay on screen until tapped
    }),
  )
})

// Tell the server this device displayed the alert, so no email fallback is sent.
// The signed receipt works without the sign-in cookie (which may have expired
// on a phone that hasn't opened the app in a while). Best effort: if it fails,
// the fallback email simply goes out.
async function showAndAck(title, tag, receipt, options) {
  await self.registration.showNotification(title, options)
  if (!tag || !/^[0-9a-f-]{36}$/i.test(tag)) return
  try {
    if (receipt) {
      await fetch('/api/push/shown', {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: tag, receipt }),
      })
    } else {
      await fetch('/api/push/ack', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [tag] }),
      })
    }
  } catch {
    // offline — fine
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const raw = (event.notification.data && event.notification.data.url) || '/notifications'
  // Only ever navigate within this app.
  const url = typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/notifications'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin && 'focus' in w) {
          return w.focus().then((c) => (c && 'navigate' in c ? c.navigate(url) : c))
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})
