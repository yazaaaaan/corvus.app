'use client'
// Corvus welcome page: what the app does, for anyone not signed in.
// Motion: Lenis smooth scroll + GSAP ScrollTrigger. Everything still reads,
// and nothing moves, under prefers-reduced-motion.  Tags: UX-A11Y
import Link from 'next/link'
import { useEffect, useRef } from 'react'
import Lenis from 'lenis'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

const MARK = 'M189.5 74.3 L244 118 L152.8 105.1 A48 48 0 1 0 152.8 166.9 L189.5 197.7 A96 96 0 1 1 189.5 74.3 Z'
const EYE = 'M125.6 66.5 a9 9 0 1 0 18 0 a9 9 0 1 0 -18 0 Z'

const LOOP = [
  { k: 'Brain', t: 'It learns you first', d: 'An interviewer asks about your wins, your clients and your opinions, and keeps the answers as a story bank every draft reads from.', live: true },
  { k: 'Studio', t: 'Write and design', d: 'Posts, hooks and carousels in each person’s voice. Claude writes, your team edits.', live: true },
  { k: 'Proof', t: 'Nothing ships unapproved', d: 'Draft, review, approved. Change notes stay on the post.', live: true },
  { k: 'Press', t: 'Calendar, Sheets, Drive', d: 'Approved posts land on the calendar, a Google Sheet row and a Drive doc, ready to post.', live: false },
  { k: 'Scout & Yung', t: 'Turn attention into leads', d: 'Scout works LinkedIn DMs, Yung works email. You approve what goes out.', live: true },
  { k: 'Pipeline', t: 'Leads to clients', d: 'One list from comments, DMs and email, with stages and the next step.', live: true },
]

export function Landing() {
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) return
    gsap.registerPlugin(ScrollTrigger)
    const lenis = new Lenis({ lerp: 0.1 })
    lenis.on('scroll', ScrollTrigger.update)
    const tick = (t: number) => lenis.raf(t * 1000)
    gsap.ticker.add(tick)
    gsap.ticker.lagSmoothing(0)

    const ctx = gsap.context(() => {
      // The raven draws itself, then fills.
      const path = root.current!.querySelector<SVGPathElement>('.mark-line')!
      const len = path.getTotalLength()
      gsap.set(path, { strokeDasharray: len, strokeDashoffset: len })
      gsap.set('.mark-fill', { opacity: 0 })
      gsap.set('.mark-eye', { scale: 0, svgOrigin: '134.6 66.5' })
      gsap.timeline({ defaults: { ease: 'expo.out' } })
        .to(path, { strokeDashoffset: 0, duration: 1.6, ease: 'power2.inOut' })
        .to('.mark-fill', { opacity: 1, duration: 0.6 }, '-=0.3')
        .to('.mark-eye', { scale: 1, duration: 0.5, ease: 'back.out(3)' }, '-=0.3')
        .from('.hero-word', { yPercent: 110, opacity: 0, stagger: 0.06, duration: 1 }, 0.2)
        .from('.hero-fade', { y: 18, opacity: 0, stagger: 0.08, duration: 0.9 }, 0.7)

      // The mark tilts and drifts as you scroll away from the hero.
      gsap.to('.hero-mark', { rotate: -12, yPercent: 18, scale: 0.86, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true } })

      // The loop: each step lights up in turn while the section is pinned.
      const steps = gsap.utils.toArray<HTMLElement>('.step')
      if (matchMedia('(min-width: 768px)').matches) gsap.set(steps, { opacity: 0.25, x: 24 })
      else gsap.set(steps, { opacity: 0.25 })
      const tl = gsap.timeline({ scrollTrigger: { trigger: '.loop', start: 'top top', end: () => `+=${steps.length * 380}`, scrub: 0.6, pin: true } })
      tl.to('.loop-ring', { strokeDashoffset: 0, ease: 'none', duration: steps.length }, 0)
      steps.forEach((s, i) => {
        tl.to(s, { opacity: 1, x: 0, duration: 0.5 }, i)
        tl.to(`.dot-${i}`, { attr: { r: 9 }, fill: '#c2321f', duration: 0.3 }, i)
      })

      // The bar turns dark over the dark section so the wordmark stays readable.
      ScrollTrigger.create({ trigger: '.loop', start: 'top 40px', end: 'bottom 40px', toggleClass: { targets: '.welcome-bar', className: 'is-dark' } })

      gsap.utils.toArray<HTMLElement>('.rise').forEach((el) => {
        gsap.from(el, { y: 40, opacity: 0, duration: 1, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 85%' } })
      })
    }, root)

    return () => { ctx.revert(); gsap.ticker.remove(tick); lenis.destroy() }
  }, [])

  const R = 150, C = 2 * Math.PI * R
  return (
    <div ref={root} className="welcome bg-[#f3f0e8] text-[#161513]">
      <header className="welcome-bar fixed inset-x-0 top-0 z-20 flex items-center justify-between px-5 py-4 transition-colors duration-500 md:px-10">
        <span className="flex items-center gap-2.5 font-semibold tracking-[-0.01em]">
          <svg viewBox="0 0 256 256" className="size-7 text-[#c2321f]" aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d={`${MARK} ${EYE}`} /></svg>
          Corvus
        </span>
        <Link href="/login" className="welcome-signin rounded-full bg-[#161513] px-4 py-2 text-sm font-medium text-[#f3f0e8] transition duration-300 hover:-translate-y-0.5">Sign in</Link>
      </header>

      <section className="hero relative flex min-h-dvh items-center overflow-hidden px-5 pt-24 pb-16 md:px-10">
        <div className="relative z-10 max-w-3xl">
          <p className="hero-fade font-mono text-xs uppercase tracking-[0.14em] text-[#5c5850]">The Atmors studio</p>
          <h1 className="mt-5 text-[clamp(52px,9vw,128px)] leading-[0.92] tracking-[-0.02em]">
            {['Write it.', 'Proof it.', 'Ship it.'].map((w) => (
              <span key={w} className="block overflow-hidden"><span className="hero-word block">{w}</span></span>
            ))}
            <span className="block overflow-hidden"><em className="hero-word block text-[#c2321f]">Sell it.</em></span>
          </h1>
          <p className="hero-fade mt-8 max-w-xl text-lg text-[#3f3c36]">
            Corvus is where Atmors builds personal brands: it learns each voice, drafts the posts and carousels, keeps the calendar, and turns the attention into leads and clients.
          </p>
          <div className="hero-fade mt-9 flex flex-wrap gap-3">
            <Link href="/login" className="rounded-full bg-[#c2321f] px-6 py-3 font-medium text-white transition-transform duration-300 hover:-translate-y-0.5">Sign in to your workspace</Link>
            <a href="#loop" className="rounded-full border border-[#161513] px-6 py-3 font-medium transition-colors hover:bg-[#161513] hover:text-[#f3f0e8]">How it works</a>
          </div>
        </div>
        <svg viewBox="0 0 256 256" aria-hidden="true" className="hero-mark pointer-events-none absolute -right-[8vw] top-1/2 w-[min(70vw,640px)] -translate-y-1/2 text-[#161513] max-md:opacity-15">
          <path className="mark-line" d={MARK} fill="none" stroke="#c2321f" strokeWidth="2" />
          <path className="mark-fill" d={MARK} fill="currentColor" />
          <path className="mark-eye" d={EYE} fill="#f3f0e8" />
        </svg>
      </section>

      <section id="loop" className="loop relative flex min-h-dvh items-center bg-[#121212] px-5 py-20 text-[#efebe3] md:px-10">
        <div className="mx-auto grid w-full max-w-6xl items-center gap-12 md:grid-cols-[1fr_1.1fr]">
          <div className="relative mx-auto aspect-square w-full max-w-[420px]">
            <svg viewBox="0 0 360 360" className="size-full -rotate-90" aria-hidden="true">
              <circle cx="180" cy="180" r={R} fill="none" stroke="#2b2926" strokeWidth="2" />
              <circle className="loop-ring" cx="180" cy="180" r={R} fill="none" stroke="#c2321f" strokeWidth="2.5" strokeDasharray={C} strokeDashoffset={C} />
              {LOOP.map((_, i) => {
                // Rounded: server and browser Math.sin differ in the last digits (hydration).
                const a = (i / LOOP.length) * 2 * Math.PI
                return <circle key={i} className={`dot-${i}`} cx={(180 + R * Math.cos(a)).toFixed(2)} cy={(180 + R * Math.sin(a)).toFixed(2)} r="6" fill="#2b2926" />
              })}
            </svg>
            <div className="absolute inset-0 grid place-items-center text-center">
              <div>
                <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#8b8579]">One loop</p>
                <p className="welcome-serif mt-2 text-4xl leading-none">attention<br />→ clients</p>
              </div>
            </div>
          </div>
          <ol className="grid gap-5">
            {LOOP.map((s) => (
              <li key={s.k} className="step border-l border-[#2b2926] pl-5">
                <p className="flex items-center gap-3 font-mono text-xs uppercase tracking-[0.12em] text-[#ff7360]">
                  {s.k}
                  {!s.live && <span className="rounded-full border border-[#5c5850] px-2 py-0.5 text-[10px] text-[#a6a094]">Building</span>}
                </p>
                <p className="welcome-serif mt-1 text-[28px] leading-tight">{s.t}</p>
                <p className="mt-1 max-w-md text-[15px] text-[#bdb7aa]">{s.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="px-5 py-28 md:px-10">
        <div className="mx-auto max-w-6xl">
          <h2 className="rise welcome-serif max-w-3xl text-[clamp(40px,6vw,84px)] leading-[0.95]">Your team, your clients, <em className="text-[#c2321f]">one workspace</em>.</h2>
          <div className="mt-14 grid gap-px overflow-hidden rounded-xl border border-[#e3ddd0] bg-[#e3ddd0] md:grid-cols-3">
            {[
              ['Workspaces', 'Invite your team with a link. Admins, reviewers and members each see what their role needs.'],
              ['Clients', 'Every client gets their own voice, pillars, calendar and approvals, kept apart from the rest.'],
              ['Claude inside', 'Claude Opus writes the posts, Claude Haiku drafts the quick stuff. Every call is metered.'],
            ].map(([t, d]) => (
              <div key={t} className="rise bg-[#fdfcf8] p-7">
                <p className="welcome-serif text-3xl">{t}</p>
                <p className="mt-3 text-[15px] text-[#5c5850]">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-[#e3ddd0] px-5 py-8 text-sm text-[#5c5850] md:px-10">
        <span>Corvus, by Atmors</span>
        <Link href="/login" className="font-medium text-[#c2321f]">Sign in →</Link>
      </footer>
    </div>
  )
}
