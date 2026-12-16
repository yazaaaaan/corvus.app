// Web app manifest: lets people add Corvus to their phone's home screen
// and open it full-screen like an app.  Tags: UX-RESPONSIVE (PWA)
import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Corvus',
    short_name: 'Corvus',
    description: 'Write, approve and publish personal-brand content; turn attention into clients.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#f3f0e8',
    theme_color: '#121212',
    icons: [
      // Corvus raven mark (rendered from public/brand/mark.svg).
      { src: '/icons/192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    // Lets the page ask Chrome (getInstalledRelatedApps) whether it is already installed.
    related_applications: [{ platform: 'webapp', url: '/manifest.webmanifest' }], // resolved against this manifest's own origin
    shortcuts: [
      { name: 'My work', url: '/my-work' },
      { name: 'Notifications', url: '/notifications' },
    ],
  }
}
