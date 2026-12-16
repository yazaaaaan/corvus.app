import type { Metadata, Viewport } from 'next'
import { headers } from 'next/headers'
import { Schibsted_Grotesk, Instrument_Serif } from 'next/font/google'
import './globals.css'
import { Toaster } from '@/components/layout/toaster'

// Applies the saved Appearance (System/Light/Dark) before first paint so the
// page never flashes the wrong theme. Mirrors lib/client/theme.ts.
// Self-hosted at build time (no request to Google from the browser).
const appFont = Schibsted_Grotesk({ subsets: ['latin'], display: 'swap', variable: '--font-app' })
const displayFont = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], display: 'swap', variable: '--font-display-face' })

const THEME_SCRIPT = `try{var t=localStorage.getItem('ot:theme');var d=t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light'}catch(e){}`

export const metadata: Metadata = {
  title: { default: 'Corvus', template: '%s · Corvus' },
  description: 'The Atmors studio: write, approve and publish personal-brand content, and turn attention into clients.',
  robots: { index: false, follow: false }, // internal tool
  // Installable to the home screen (see app/manifest.ts).
  icons: {
    icon: [{ url: '/icons/32.png', sizes: '32x32', type: 'image/png' }, { url: '/icons/48.png', sizes: '48x48', type: 'image/png' }],
    apple: { url: '/icons/180.png', sizes: '180x180', type: 'image/png' },
  },
  appleWebApp: { capable: true, title: 'Corvus', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
  // Follow the phone's font-size setting, including in the installed app.
  other: { 'text-scale': 'scale' },
}

// viewport-fit=cover + env(safe-area-inset-*) keeps content clear of notches
// and the home indicator when opened from the home screen.
export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover',
  themeColor: [{ media: '(prefers-color-scheme: light)', color: '#f3f0e8' }, { media: '(prefers-color-scheme: dark)', color: '#0f0f0e' }],
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined // per-request CSP nonce (proxy.ts)
  return (
    <html lang="en" data-theme="light" className={`${appFont.variable} ${displayFont.variable}`} suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">
          Skip to content
        </a>
        {children}
        <Toaster />
      </body>
    </html>
  )
}
