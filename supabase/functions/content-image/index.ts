// content-image: makes a LinkedIn post image with Cloudflare Workers AI's free
// image models, entirely on Supabase (no Vercel CPU). All models share
// Cloudflare's 10,000 free neurons a day and answer straight away; the image
// is saved to the private content-media bucket at once. If a model fails, Flux
// 1 Schnell is tried instead and the row records that.
//   POST (admin's session)            make an image for a post -> { id, ready }
//   POST ?sweep=1 (scheduler token)   pg_cron: fail jobs left pending by a crash
// Secrets: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN (Workers AI Read + Edit).
// Tags: CONTENT SEC-AUTHZ SEC-SECRETS SEC-FILES
import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const SHAPES = ['1:1', '4:5', '16:9'] as const
type Shape = (typeof SHAPES)[number]
const SIZE: Record<Shape, [number, number]> = { '1:1': [1024, 1024], '4:5': [1024, 1280], '16:9': [1344, 768] }

// How each model is called (from Cloudflare's model schemas). FLUX.2 takes
// multipart form fields; Leonardo and Flux 1 take JSON; Phoenix answers with
// raw JPEG bytes, the others with JSON { image: base64 }.
type Spec = { cf: string; kind: 'multipart' | 'json'; body: (prompt: string, w: number, h: number) => Record<string, string | number> }
const MODELS: Record<string, Spec> = {
  'cf-flux-2-klein': { cf: '@cf/black-forest-labs/flux-2-klein-4b', kind: 'multipart', body: (p, w, h) => ({ prompt: p.slice(0, 4000), width: w, height: h }) },
  'cf-flux-2-klein-9b': { cf: '@cf/black-forest-labs/flux-2-klein-9b', kind: 'multipart', body: (p, w, h) => ({ prompt: p.slice(0, 4000), width: w, height: h }) },
  'cf-flux-2-dev': { cf: '@cf/black-forest-labs/flux-2-dev', kind: 'multipart', body: (p, w, h) => ({ prompt: p.slice(0, 4000), width: w, height: h }) },
  'cf-lucid-origin': { cf: '@cf/leonardo/lucid-origin', kind: 'json', body: (p, w, h) => ({ prompt: p, width: w, height: h, steps: 20, guidance: 4.5 }) },
  'cf-phoenix': { cf: '@cf/leonardo/phoenix-1.0', kind: 'json',
    body: (p, w, h) => ({ prompt: p, width: w, height: h, num_steps: 25, guidance: 3, negative_prompt: 'blurry, low quality, watermark, distorted text, extra fingers' }) },
  'cf-flux-1-schnell': { cf: '@cf/black-forest-labs/flux-1-schnell', kind: 'json', body: (p) => ({ prompt: p.slice(0, 2048), steps: 8 }) },
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

/** The image prompt from the post: what it's about, for whom, and the house rules. */
function buildPrompt(p: { name: string; role: string; topic: string; draft: string; show: string; shape: string }) {
  const post = p.draft.trim() ? p.draft.trim().slice(0, 1500) : p.topic
  return [
    `Create one scroll-stopping image for a LinkedIn post by ${p.name}${p.role ? ` (${p.role})` : ''}.`,
    `The post is about: ${p.topic}.`,
    p.show.trim() ? `What to show: ${p.show.trim().slice(0, 500)}.` : 'Show one clear, concrete visual idea from the post, not a generic stock photo.',
    'Look: high-end editorial photography or polished modern illustration; razor-sharp focus, rich fine detail, professional lighting with depth, true-to-life colour, one strong focal point, thoughtful composition. Premium magazine quality, not stock-photo cliché.',
    'If the image has any text, use at most 8 words, spelled exactly right, large and easy to read on a phone.',
    'No real company logos, no watermarks, no signatures, no borders, no collage of many small pictures.',
    `Aspect ratio ${p.shape}.`,
    '',
    'Post text for context (do not copy it into the image):',
    post,
  ].join('\n').slice(0, 6000)
}

type Run = { ok: true; bytes: Uint8Array } | { ok: false; status: number; message: string }

async function runModel(spec: Spec, prompt: string, w: number, h: number): Promise<Run> {
  const fields = spec.body(prompt, w, h)
  let body: BodyInit
  const headers: Record<string, string> = { Authorization: `Bearer ${Deno.env.get('CLOUDFLARE_API_TOKEN')}` }
  if (spec.kind === 'multipart') {
    const form = new FormData()
    for (const [k, v] of Object.entries(fields)) form.append(k, String(v))
    body = form
  } else {
    body = JSON.stringify(fields)
    headers['Content-Type'] = 'application/json'
  }
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${Deno.env.get('CLOUDFLARE_ACCOUNT_ID')}/ai/run/${spec.cf}`, {
    method: 'POST', headers, body, signal: AbortSignal.timeout(120_000),
  }).catch(() => null)
  if (!res) return { ok: false, status: 504, message: 'Cloudflare didn’t answer in time.' }
  const type = res.headers.get('content-type') ?? ''
  if (res.ok && type.startsWith('image/')) return { ok: true, bytes: new Uint8Array(await res.arrayBuffer()) }
  const out = await res.json().catch(() => null) as { result?: { image?: string }; image?: string; errors?: { message?: string }[] } | null
  const b64 = out?.result?.image ?? out?.image ?? ''
  if (res.ok && b64) return { ok: true, bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) }
  return { ok: false, status: res.status, message: out?.errors?.[0]?.message ?? '' }
}

async function start(req: Request) {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'Sign in required.' }, 401)
  if (!(Deno.env.get('CLOUDFLARE_ACCOUNT_ID') && Deno.env.get('CLOUDFLARE_API_TOKEN'))) {
    return json({ error: 'Images aren’t set up yet: add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Supabase.' }, 503)
  }
  const body = await req.json().catch(() => ({})) as { post_id?: string; model?: string; aspect_ratio?: string; show?: string }
  if (!body.post_id || !/^[0-9a-f-]{36}$/i.test(body.post_id)) return json({ error: 'Unknown post.' }, 422)
  const model = body.model && MODELS[body.model] ? body.model : 'cf-flux-2-klein'
  const shape = SHAPES.find((s) => s === body.aspect_ratio) ?? '1:1'

  // Read and open the job with the caller's own session: RLS and the database
  // function decide whether they may (admins only).
  const user = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  const { data: post } = await user.from('content_posts').select('id, person_id, topic, draft').eq('id', body.post_id).maybeSingle()
  if (!post) return json({ error: 'Post not found.' }, 404)
  const { data: person } = await user.from('content_people').select('name, role').eq('id', post.person_id).maybeSingle()
  const prompt = buildPrompt({ name: person?.name ?? 'the author', role: person?.role ?? '', topic: post.topic, draft: post.draft ?? '', show: String(body.show ?? ''), shape })
  const { data: job, error } = await user.rpc('start_content_image', { p_post_id: post.id, p_model: model, p_aspect_ratio: shape, p_prompt: prompt })
  if (error || !job) return json({ error: error?.message ?? 'Could not start.' }, 403)

  const fail = async (why: string, status = 502) => {
    await admin.rpc('finish_content_image', { p_id: job.id, p_ok: false, p_storage_path: null, p_error: why, p_credits: null })
    return json({ error: why }, status)
  }

  const [w, h] = SIZE[shape]
  let r = await runModel(MODELS[model]!, prompt, w, h)
  if (!r.ok && (r.status === 401 || r.status === 403)) return await fail('Cloudflare rejected the token. Check CLOUDFLARE_API_TOKEN in Supabase.')
  if (!r.ok && model !== 'cf-flux-1-schnell') {
    console.error('[content-image]', model, 'failed, falling back', r.status, r.message)
    await admin.rpc('set_content_image_fallback', { p_id: job.id })
    r = await runModel(MODELS['cf-flux-1-schnell']!, prompt, 1024, 1024)
  }
  if (!r.ok) {
    if (r.status === 429 || /limit|quota|neuron|exceed/i.test(r.message)) {
      return await fail('Today’s free Cloudflare allowance is used up (it resets at 05:30 IST). Try again tomorrow, or use a lighter model.', 429)
    }
    return await fail(`Cloudflare couldn’t make the image (${r.status}${r.message ? `: ${r.message.slice(0, 120)}` : ''}).`)
  }

  const png = r.bytes[0] === 0x89 && r.bytes[1] === 0x50
  const path = `${job.organization_id}/${post.id}/${job.id}.${png ? 'png' : 'jpg'}`
  const up = await admin.storage.from('content-media').upload(path, r.bytes, { contentType: png ? 'image/png' : 'image/jpeg', upsert: true })
  if (up.error) return await fail('Couldn’t save the image. Try again.')
  await admin.rpc('finish_content_image', { p_id: job.id, p_ok: true, p_storage_path: path, p_error: null, p_credits: 0 })
  return json({ id: job.id, ready: true })
}

/** pg_cron: anything still pending after 90 s was cut off mid-run; mark it failed so it can be retried. */
async function sweep(req: Request) {
  const auth = req.headers.get('authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  const { data: ok } = await admin.rpc('calendly_cron_token_ok', { p_token: token })
  if (ok !== true) return json({ error: 'unauthorized' }, 401)
  const { data: jobs } = await admin.rpc('content_images_to_sweep')
  for (const j of (jobs ?? []) as { id: string }[]) {
    await admin.rpc('finish_content_image', { p_id: j.id, p_ok: false, p_storage_path: null, p_error: 'The image didn’t finish; try again.', p_credits: null })
  }
  return json({ failed: (jobs ?? []).length })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const url = new URL(req.url)
  try {
    if (url.searchParams.has('sweep')) return await sweep(req)
    if (url.searchParams.has('cb')) return json({ ok: true }) // old Muapi callbacks: nothing to do
    return await start(req)
  } catch (e) {
    console.error('[content-image]', (e as Error).message)
    return json({ error: 'Something went wrong making the image. Try again.' }, 500)
  }
})
