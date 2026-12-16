// CSRF defence for cookie-authenticated JSON APIs.             Tags: SEC-CSRF
// A mutating request is accepted only if the browser says it is same-origin:
// its Origin must equal either the configured APP_URL or the host the request
// was actually sent to (the same rule Next.js uses for Server Actions). Browsers
// do not let pages forge the Origin header, so a cross-site page can never pass.
// (Auth cookies are also SameSite=Lax and the API only accepts JSON bodies,
// which cross-site HTML forms cannot send.)
export function isSameOrigin(
  origin: string | null,
  secFetchSite: string | null,
  appUrl: string,
  requestHost?: string | null,
): boolean {
  if (secFetchSite && !['same-origin', 'none'].includes(secFetchSite)) return false
  if (!origin) return secFetchSite === 'same-origin'
  let o: URL
  try {
    o = new URL(origin)
  } catch {
    return false
  }
  if (o.protocol !== 'https:' && o.protocol !== 'http:') return false
  try {
    if (o.origin === new URL(appUrl).origin) return true
  } catch {
    // misconfigured APP_URL: fall through to the host comparison
  }
  if (!requestHost) return false
  const host = requestHost.split(',')[0]!.trim().toLowerCase()
  return o.host.toLowerCase() === host
}
