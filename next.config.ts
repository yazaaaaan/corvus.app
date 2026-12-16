// Tags: SEC-HEADERS (PRD §15, §18.2 HTTPS)
import type { NextConfig } from 'next'

// CSP is set per-request (with a nonce) in proxy.ts. These are the static ones.
const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
]

const nextConfig: NextConfig = {
  // A self-contained server (.next/standalone) for the Cloud Run container.
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // No remote image optimization surface (see GHSA-2464-fhr4-w9xw class of issues).
  images: { unoptimized: true },
  // Revisiting a page (main sections, tabs, back button) within 2 min shows it
  // instantly from the browser with no server work at all; so does a page
  // loaded on hover (HoverLink, prefetch true -> `static`). Live updates
  // (RealtimeRefresh: tasks, help, every new notification) and every action
  // call router.refresh(), which drops these copies, so a real change shows at
  // once. Leads/Meetings/Outreach data that changes without a notification can
  // be up to 2 min old on a revisit (the Refresh button fetches it now).
  experimental: { staleTimes: { dynamic: 120, static: 120 } },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
    ]
  },
}

export default nextConfig
