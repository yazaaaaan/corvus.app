// "Paste from Sales Navigator" — the pure parts, shared by the browser and the
// server: size limits, turning the copied page into plain text that keeps the
// profile links, and checking each person the model read off it.  Tags: LEADS SEC-INPUT
export const PASTE_MAX_LEADS = 25
export const PASTE_MAX_CHARS = 50_000
/** Used when a card shows no signal badge (the field is required). */
export const DEFAULT_PASTE_SIGNAL = 'In a Sales Navigator search'

export type PastedLead = { name: string; profile_url: string; title: string; company: string; signal: string }

const PROFILE_PATH = /^\/(in|sales\/lead|sales\/people)\/[^\s/]+/i

/** A LinkedIn person link in one spelling (matches the database's), or null. */
export function normalizeProfileUrl(raw: string): string | null {
  let u: URL
  try { u = new URL(raw.trim().replace(/^(?!https?:\/\/)/i, 'https://')) } catch { return null }
  const host = u.hostname.toLowerCase()
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  if (host !== 'linkedin.com' && !/^[a-z0-9-]+\.linkedin\.com$/.test(host)) return null
  const path = u.pathname.replace(/\/+$/, '')
  if (!PROFILE_PATH.test(path)) return null
  const url = `https://${host}${/^\/in\//i.test(path) ? path.toLowerCase() : path}`
  return url.length <= 500 ? url : null
}

const cut = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
/** Sales Navigator writes "Acme (+1)" for people with more than one current company. */
export const cleanCompany = (s: unknown) => cut(String(s ?? '').replace(/\s*\(\+\d+\)/g, ''), 200)

/** Keep real people with a LinkedIn link: trimmed, de-duplicated, at most 25. */
export function cleanPastedLeads(raw: { name?: unknown; profile_url?: unknown; title?: unknown; company?: unknown; signal?: unknown }[]): PastedLead[] {
  const seen = new Set<string>()
  const out: PastedLead[] = []
  for (const r of raw) {
    const url = normalizeProfileUrl(String(r.profile_url ?? ''))
    const name = cut(r.name, 120)
    if (!url || !name || seen.has(url)) continue
    seen.add(url)
    out.push({ name, profile_url: url, title: cut(r.title, 300), company: cleanCompany(r.company), signal: cut(r.signal, 300) })
    if (out.length === PASTE_MAX_LEADS) break
  }
  return out
}

/** Collapse runs of blank space and empty lines; keep it under the size cap. */
export function compactPaste(text: string) {
  return text.replace(/[ \t ]+/g, ' ').replace(/ *\n[\s]*/g, '\n').trim().slice(0, PASTE_MAX_CHARS)
}

/**
 * Plain text of a copied page with each LinkedIn person link written after its
 * text as " [link: …]". Works on a parsed (never displayed) document, so
 * nothing in the paste runs or renders.
 */
export function pageTextWithLinks(root: Node): string {
  const parts: string[] = []
  const BLOCK = /^(DIV|P|LI|TR|SECTION|ARTICLE|H[1-6]|BR|DT|DD|TABLE|UL|OL)$/
  const walk = (n: Node) => {
    if (n.nodeType === 3) { parts.push(n.textContent ?? ''); return }
    if (n.nodeType !== 1) return
    const el = n as Element
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|IMG|BUTTON)$/.test(el.tagName.toUpperCase())) return
    for (const c of Array.from(el.childNodes)) walk(c)
    if (el.tagName.toUpperCase() === 'A') {
      const href = el.getAttribute('href') ?? ''
      const abs = href.startsWith('/') ? `https://www.linkedin.com${href}` : href
      if (normalizeProfileUrl(abs)) parts.push(` [link: ${abs.split(/[?#]/)[0]}] `)
    }
    if (BLOCK.test(el.tagName.toUpperCase())) parts.push('\n')
  }
  walk(root)
  return compactPaste(parts.join(''))
}
