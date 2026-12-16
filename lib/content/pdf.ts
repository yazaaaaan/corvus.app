// A tiny PDF writer for carousels: one JPEG per page, nothing else. JPEGs go
// into the PDF as-is (DCTDecode), so no image work or library is needed and
// it runs in the browser. Pure and unit-tested.  Tags: CONTENT

/** Build a PDF with one full-page JPEG per page. Page size is in points (1/72 inch). */
export function imagesToPdf(jpegs: Uint8Array[], px: { w: number; h: number }, pt: { w: number; h: number }): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part
    chunks.push(bytes)
    length += bytes.length
  }
  const object = (n: number, body: () => void) => {
    offsets[n] = length
    push(`${n} 0 obj\n`)
    body()
    push('\nendobj\n')
  }

  // Objects: 1 catalog, 2 pages, then per page i: page (3+3i), image (4+3i), content (5+3i).
  const pageIds = jpegs.map((_, i) => 3 + i * 3)
  push('%PDF-1.4\n%âãÏÓ\n')
  object(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'))
  object(2, () => push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${jpegs.length} >>`))
  jpegs.forEach((jpeg, i) => {
    const page = 3 + i * 3
    const img = page + 1
    const content = page + 2
    object(page, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pt.w} ${pt.h}] /Resources << /XObject << /Im${i} ${img} 0 R >> >> /Contents ${content} 0 R >>`))
    object(img, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${px.w} /Height ${px.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`)
      push(jpeg)
      push('\nendstream')
    })
    const draw = `q ${pt.w} 0 0 ${pt.h} 0 0 cm /Im${i} Do Q`
    object(content, () => push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`))
  })

  const xref = length
  const count = 3 + jpegs.length * 3
  push(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let n = 1; n < count; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  const out = new Uint8Array(length)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}
