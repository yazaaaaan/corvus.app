'use client'
// Carousel editor: Claude drafts the slides (server), the admin edits text,
// order and look, and the browser draws each 1080×1350 slide on a canvas and
// builds the PDF itself (lib/content/pdf.ts): no server work for previews or
// downloads. Saves go straight to Supabase (RPC, admin-checked).
// Tags: CONTENT UX-STATES UX-A11Y
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { api } from '@/lib/client/api'
import { toast } from '@/lib/client/toast'
import { useRefresh } from '@/lib/client/use-refresh'
import { getBrowserClient } from '@/lib/supabase/browser'
import { DEFAULT_ACCENT, fitFont, MAX_SLIDES, SLIDE_H, SLIDE_W, THEMES, wrapText, type Carousel, type CarouselTheme, type Slide } from '@/lib/content/carousel'
import { imagesToPdf } from '@/lib/content/pdf'
import type { MediaWithUrl } from '@/lib/content/load'

const PAD = 96
const INNER = SLIDE_W - PAD * 2

type Look = { theme: CarouselTheme; accent: string; name: string; role: string; cover: HTMLImageElement | null; font: string }

function fontFamily() {
  return typeof document === 'undefined' ? 'sans-serif' : getComputedStyle(document.body).fontFamily || 'sans-serif'
}

/** Draw one slide at full size. */
function drawSlide(canvas: HTMLCanvasElement, slide: Slide, i: number, total: number, look: Look) {
  canvas.width = SLIDE_W
  canvas.height = SLIDE_H
  const c = canvas.getContext('2d')!
  const t = THEMES[look.theme]
  const f = look.font
  const measureAt = (weight: number) => (size: number) => { c.font = `${weight} ${size}px ${f}`; return (s: string) => c.measureText(s).width }

  c.fillStyle = t.bg(look.accent)
  c.fillRect(0, 0, SLIDE_W, SLIDE_H)

  let top = PAD
  if (i === 0 && look.cover) {
    const box = 620
    const img = look.cover
    const scale = Math.max(SLIDE_W / img.naturalWidth, box / img.naturalHeight)
    const w = img.naturalWidth * scale
    const h = img.naturalHeight * scale
    c.save()
    c.beginPath(); c.rect(0, 0, SLIDE_W, box); c.clip()
    c.drawImage(img, (SLIDE_W - w) / 2, (box - h) / 2, w, h)
    c.restore()
    top = box + 64
  }

  // Accent bar and slide number.
  c.fillStyle = t.bar(look.accent)
  c.fillRect(PAD, top, 96, 12)
  c.font = `600 32px ${f}`
  c.fillStyle = t.muted
  c.textAlign = 'right'
  c.fillText(`${i + 1}/${total}`, SLIDE_W - PAD, top + 14)
  c.textAlign = 'left'

  const isCover = i === 0
  const title = fitFont(slide.title, isCover ? (look.cover ? [84, 76, 68, 60] : [108, 96, 84, 76, 68]) : [80, 72, 64, 56],
    INNER, isCover ? (look.cover ? 3 : 5) : 4, measureAt(800))
  let y = top + (isCover && !look.cover ? 200 : 110)
  c.fillStyle = t.title
  c.font = `800 ${title.size}px ${f}`
  for (const line of title.lines) { y += title.size * 1.12; c.fillText(line, PAD, y) }

  if (slide.body) {
    const footerTop = SLIDE_H - 190
    const sizes = isCover ? [46, 42, 38] : [50, 46, 42, 38, 34]
    let body = fitFont(slide.body, sizes, INNER, 99, measureAt(400))
    // Shrink until it fits above the footer.
    for (const s of sizes) {
      const lines = wrapText(slide.body, INNER, measureAt(400)(s))
      if (y + 56 + lines.length * s * 1.4 <= footerTop) { body = { size: s, lines }; break }
    }
    const room = Math.max(1, Math.floor((footerTop - y - 56) / (body.size * 1.4)))
    c.fillStyle = isCover ? t.muted : t.body
    c.font = `400 ${body.size}px ${f}`
    y += 56
    for (const line of body.lines.slice(0, room)) { y += body.size * 1.4; c.fillText(line, PAD, y - body.size * 0.4) }
  }

  // Footer: who it's by, and "Swipe" on all but the last slide.
  c.fillStyle = t.muted
  c.fillRect(PAD, SLIDE_H - 170, INNER, 2)
  c.fillStyle = t.title
  c.font = `700 34px ${f}`
  c.fillText(look.name, PAD, SLIDE_H - 108)
  if (look.role) {
    c.fillStyle = t.muted
    c.font = `400 28px ${f}`
    c.fillText(wrapText(look.role, INNER - 260, measureAt(400)(28))[0] ?? '', PAD, SLIDE_H - 66)
  }
  if (i < total - 1) {
    c.fillStyle = t.bar(look.accent)
    c.font = `700 32px ${f}`
    c.textAlign = 'right'
    c.fillText('Swipe →', SLIDE_W - PAD, SLIDE_H - 90)
    c.textAlign = 'left'
  }
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous' // so the canvas stays exportable
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = url
  })
}

const blank = (): Slide[] => [
  { title: 'Your hook goes here', body: 'One line that makes people swipe.' },
  { title: 'Point one', body: 'Say one thing per slide.' },
  { title: 'The takeaway', body: 'Follow for more like this.' },
]

export function CarouselDialog({ postId, topic, person, ready, carousel, images }: {
  postId: string; topic: string; person: { name: string; role: string }; ready: boolean; carousel: Carousel | null; images: MediaWithUrl[]
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const fid = useId()
  const [, refresh] = useRefresh()
  const [slides, setSlides] = useState<Slide[]>(carousel?.slides ?? [])
  const [theme, setTheme] = useState<CarouselTheme>(carousel?.theme ?? 'light')
  const [accent, setAccent] = useState(carousel?.accent ?? DEFAULT_ACCENT)
  const [coverId, setCoverId] = useState<string | null>(carousel?.cover_media_id ?? null)
  const [cover, setCover] = useState<HTMLImageElement | null>(null)
  const [previews, setPreviews] = useState<string[]>([])
  const [busy, setBusy] = useState<'ai' | 'save' | 'pdf' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const ready_images = images.filter((m) => m.status === 'ready' && m.url)
  const imageKey = ready_images.map((m) => `${m.id}:${m.url}`).join('|')

  // Load the chosen cover image (signed URL from our bucket).
  useEffect(() => {
    let live = true
    const url = ready_images.find((m) => m.id === coverId)?.url
    if (!url) { setCover(null); return }
    loadImage(url).then((img) => { if (live) setCover(img) })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- imageKey stands for the image list
  }, [coverId, imageKey])

  const look = useCallback((): Look => ({ theme, accent, name: person.name, role: person.role, cover, font: fontFamily() }), [theme, accent, person.name, person.role, cover])

  // Previews: draw small copies whenever the slides or look change (debounced).
  useEffect(() => {
    if (!open || slides.length === 0) { setPreviews([]); return }
    const t = setTimeout(async () => {
      await document.fonts?.ready
      const canvas = document.createElement('canvas')
      const out: string[] = []
      for (let i = 0; i < slides.length; i++) {
        drawSlide(canvas, slides[i]!, i, slides.length, look())
        try { out.push(canvas.toDataURL('image/jpeg', 0.6)) } catch { out.push('') }
      }
      setPreviews(out)
    }, 250)
    return () => clearTimeout(t)
  }, [open, slides, look])

  function openDialog() {
    setSlides(carousel?.slides ?? [])
    setTheme(carousel?.theme ?? 'light')
    setAccent(carousel?.accent ?? DEFAULT_ACCENT)
    setCoverId(carousel?.cover_media_id ?? null)
    setError(null)
    setOpen(true)
    ref.current?.showModal()
  }

  async function aiDraft() {
    setBusy('ai'); setError(null)
    const res = await api<Carousel>(`/api/content/posts/${postId}/carousel`, 'POST', {}, { timeoutMs: 150_000 })
    setBusy(null)
    if (!res.ok) { setError(res.message); return }
    setSlides(res.data.slides)
    toast('Slides written. Edit anything, then Save or Download.')
    refresh()
  }

  async function save(quiet = false) {
    setBusy('save'); setError(null)
    const { error: err } = await getBrowserClient().rpc('save_content_carousel', {
      p_post_id: postId, p_slides: slides, p_theme: theme, p_accent: accent, p_cover_media_id: coverId,
    })
    setBusy(null)
    if (err) { setError(err.message.replace(/^OT\d+:\s*/, '') || 'Couldn’t save. Try again.'); return false }
    if (!quiet) toast('Carousel saved')
    refresh()
    return true
  }

  async function download() {
    setBusy('pdf'); setError(null)
    try {
      await document.fonts?.ready
      const canvas = document.createElement('canvas')
      const jpegs: Uint8Array[] = []
      for (let i = 0; i < slides.length; i++) {
        drawSlide(canvas, slides[i]!, i, slides.length, look())
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.92))
        if (!blob) throw new Error('blank')
        jpegs.push(new Uint8Array(await blob.arrayBuffer()))
      }
      const pdf = imagesToPdf(jpegs, { w: SLIDE_W, h: SLIDE_H }, { w: SLIDE_W * 0.75, h: SLIDE_H * 0.75 })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([pdf.buffer as ArrayBuffer], { type: 'application/pdf' }))
      a.download = `${person.name} - ${topic}`.replace(/[^\w\s.-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) + '.pdf'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
      await save(true)
      toast('PDF downloaded: upload it on LinkedIn as a document post')
    } catch {
      setError(cover ? 'Couldn’t build the PDF with this cover image. Pick “No cover image” and try again.' : 'Couldn’t build the PDF. Try again.')
    }
    setBusy(null)
  }

  async function remove() {
    setBusy('delete')
    const { error: err } = await getBrowserClient().rpc('delete_content_carousel', { p_post_id: postId })
    setBusy(null)
    if (err) { setError('Couldn’t delete. Try again.'); return }
    toast('Carousel deleted')
    setSlides([])
    ref.current?.close()
    refresh()
  }

  const update = (i: number, patch: Partial<Slide>) => setSlides((s) => s.map((x, k) => (k === i ? { ...x, ...patch } : x)))
  const move = (i: number, d: -1 | 1) => setSlides((s) => {
    const j = i + d
    if (j < 0 || j >= s.length) return s
    const n = [...s]; [n[i], n[j]] = [n[j]!, n[i]!]; return n
  })

  return (
    <>
      <button type="button" className="btn-ghost btn-sm" onClick={openDialog}>
        ▦ {carousel ? `Carousel (${carousel.slides.length})` : 'Carousel'}
      </button>
      <dialog ref={ref} aria-labelledby={`${fid}-h`} onClose={() => setOpen(false)} className="sheet sm:w-[min(60rem,calc(100vw-2rem))]">
        <div className="space-y-4 p-4">
          <h2 id={`${fid}-h`} className="h2 break-words">Carousel · {topic}</h2>

          {slides.length === 0 ? (
            <div className="space-y-3">
              <p className="muted">A carousel is a swipeable PDF. The AI turns this post into 6–9 slides in {person.name}’s voice; you can edit everything after.</p>
              {error && <p role="alert" className="field-error">{error}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-primary" disabled={!ready || busy !== null} onClick={aiDraft}
                  title={ready ? undefined : 'Fill in the voice profile first'}>{busy === 'ai' ? 'Writing slides… (up to a minute)' : '✦ Make slides with AI'}</button>
                <button type="button" className="btn-secondary" onClick={() => setSlides(blank())}>Start from a blank template</button>
              </div>
            </div>
          ) : (
            <>
              <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" aria-label="Preview">
                {slides.map((_, i) => (
                  <div key={i} className="shrink-0">
                    {previews[i]
                      // eslint-disable-next-line @next/next/no-img-element -- local canvas preview
                      ? <img src={previews[i]} alt={`Slide ${i + 1} preview`} className="h-48 w-auto rounded-md border border-line" />
                      : <div className="h-48 w-[154px] animate-pulse rounded-md border border-line bg-canvas" />}
                  </div>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <fieldset>
                  <legend className="label">Theme</legend>
                  <div className="flex gap-1.5">
                    {(Object.keys(THEMES) as CarouselTheme[]).map((k) => (
                      <label key={k} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-sm">
                        <input type="radio" name={`${fid}-theme`} checked={theme === k} onChange={() => setTheme(k)} /> {THEMES[k].label}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div>
                  <label htmlFor={`${fid}-a`} className="label">Accent colour</label>
                  <input id={`${fid}-a`} type="color" value={accent} onChange={(e) => setAccent(e.target.value)} className="h-10 w-20 cursor-pointer rounded-md border border-line bg-surface" />
                </div>
                <div>
                  <label htmlFor={`${fid}-c`} className="label">Cover image</label>
                  <select id={`${fid}-c`} className="input" value={coverId ?? ''} onChange={(e) => setCoverId(e.target.value || null)}>
                    <option value="">No cover image</option>
                    {ready_images.map((m, k) => <option key={m.id} value={m.id}>Image {k + 1}{m.model === 'upload' ? ' (uploaded)' : ''}</option>)}
                  </select>
                </div>
              </div>

              <ol className="space-y-2">
                {slides.map((s, i) => (
                  <li key={i} className="rounded-lg border border-line p-2.5">
                    <div className="mb-1.5 flex items-center gap-1">
                      <span className="text-xs font-semibold text-ink-soft">Slide {i + 1}{i === 0 ? ' · hook' : i === slides.length - 1 ? ' · takeaway' : ''}</span>
                      <span className="ml-auto inline-flex gap-1">
                        <button type="button" className="btn-ghost btn-sm" aria-label={`Move slide ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                        <button type="button" className="btn-ghost btn-sm" aria-label={`Move slide ${i + 1} down`} disabled={i === slides.length - 1} onClick={() => move(i, 1)}>↓</button>
                        <button type="button" className="btn-ghost btn-sm text-danger" aria-label={`Remove slide ${i + 1}`} disabled={slides.length <= 1}
                          onClick={() => setSlides((x) => x.filter((_, k) => k !== i))}>✕</button>
                      </span>
                    </div>
                    <label className="sr-only" htmlFor={`${fid}-t${i}`}>Slide {i + 1} title</label>
                    <input id={`${fid}-t${i}`} className="input mb-1.5 font-semibold" maxLength={120} value={s.title} onChange={(e) => update(i, { title: e.target.value })} placeholder="Title" />
                    <label className="sr-only" htmlFor={`${fid}-b${i}`}>Slide {i + 1} text</label>
                    <textarea id={`${fid}-b${i}`} className="input" rows={2} maxLength={400} value={s.body} onChange={(e) => update(i, { body: e.target.value })} placeholder="Text (optional)" />
                  </li>
                ))}
              </ol>
              {slides.length < MAX_SLIDES && (
                <button type="button" className="btn-secondary btn-sm" onClick={() => setSlides((s) => [...s.slice(0, -1), { title: 'New point', body: '' }, ...s.slice(-1)])}>
                  + Add slide
                </button>
              )}

              {error && <p role="alert" className="field-error">{error}</p>}
              <div className="sheet-actions flex-wrap">
                {carousel && <button type="button" className="btn-ghost text-danger" disabled={busy !== null} onClick={remove}>{busy === 'delete' ? 'Deleting…' : 'Delete carousel'}</button>}
                <button type="button" className="btn-ghost" onClick={() => ref.current?.close()}>Close</button>
                {ready && <button type="button" className="btn-secondary" disabled={busy !== null} onClick={aiDraft}>{busy === 'ai' ? 'Rewriting…' : '✦ Redo with AI'}</button>}
                <button type="button" className="btn-secondary" disabled={busy !== null || slides.some((s) => !s.title.trim())} onClick={() => save()}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
                <button type="button" className="btn-primary" disabled={busy !== null || slides.some((s) => !s.title.trim())} onClick={download}>{busy === 'pdf' ? 'Building PDF…' : '⬇ Download PDF'}</button>
              </div>
              <p className="hint">On LinkedIn: start a post → <b>Add a document</b> → upload the PDF → give it a title. Each page shows as a slide.</p>
            </>
          )}
        </div>
      </dialog>
    </>
  )
}
