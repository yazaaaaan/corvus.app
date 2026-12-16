// Turns web addresses inside user text into clickable links (new tab). Everything
// else stays plain text, escaped by React — never rendered as HTML.  Tags: ui
// http(s)://… or www.… up to the next space or bracket/quote.
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi
// Sentence punctuation that usually ends a sentence, not the address.
const TRAILING = /[.,;:!?)\]}]+$/

export function Linkify({ text, className = 'link break-all' }: { text: string | null | undefined; className?: string }) {
  if (!text) return null
  const parts: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0]
    const trail = url.match(TRAILING)?.[0] ?? ''
    // Keep a closing ")" that belongs to the address, e.g. wiki links.
    const keep = trail.startsWith(')') && url.includes('(') ? 1 : 0
    url = url.slice(0, url.length - trail.length + keep)
    const start = m.index
    if (start > last) parts.push(text.slice(last, start))
    const href = /^https?:\/\//i.test(url) ? url : `https://${url}`
    parts.push(<a key={start} href={href} target="_blank" rel="noopener noreferrer nofollow" className={className}>{url}</a>)
    last = start + url.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return <>{parts}</>
}
