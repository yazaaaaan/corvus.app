# Corvus

The Atmors studio: learn each person's voice, write and design their LinkedIn
content, get it approved, and turn the attention into leads and clients.

Built from the Atmors Ops codebase (Next.js 16, Supabase with RLS, Vitest,
Playwright). The full plan is in [docs/PLAN.md](docs/PLAN.md).

## What's in it

| Area | What it does |
|---|---|
| **Workspaces** | Each workspace holds its team, clients and data. Invite teammates with a link; admins, reviewers and members see what their role needs. |
| **Brain** (`/brain`) | Claude interviews each member one question at a time, builds on earlier answers, and keeps a story bank (`brain_entries`, RLS per workspace). |
| **Content** | People you write for (in-house or clients), calendar, carousel editor, approvals. |
| **Scout** | LinkedIn DM drafting and the daily outreach plan (was "Lincoln" in Ops). |
| **Yung** | Email agent leads and approvals, synced from the local agent by `scripts/yung-sync.mjs` (was "Harvey" in Ops). |
| **Leads, Meetings, Reports** | The pipeline and the team's day. |

## Set up

1. `npm ci`
2. Copy `.env.example` to `.env.local` and fill in:
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (Supabase project settings)
   - `ANTHROPIC_API_KEY` for the Brain (Claude Opus 5.5)
   - `APP_URL`
3. Apply the migrations: `npx supabase link --project-ref lwthabhjwmirvhjcsyle` then `npx supabase db push`
4. `npm run dev`

## Check

`npm run typecheck`, `npm run test:unit`, `npm run test:db`, `npm run build`.

## Brand

Raven ink `#121212`, cream `#F3F0E8`, Atmors red `#C2321F` (`#FF7360` on dark).
Instrument Serif for display, Schibsted Grotesk for UI. The mark is a raven's
head drawn as a C: `public/brand/mark.svg`.
