# Corvus: build plan

*Corvus (Latin: raven). Clever, and it carries messages.*

One app where Yazan and the Atmors team write, design, approve, publish and sell: posts, carousels, comments, the content calendar, leads and the pipeline. It is for internal use first; video comes later.

Status: plan, 16 December 2026. Nothing is built yet.

---

## 1. Decisions so far

| Decision | Choice |
|---|---|
| Name | **Corvus** |
| Users | Yazan and the Atmors team first. Clients later |
| Code | A **fresh repo** (`yazaaaaan/corvus`, private), started from a copy of the Atmors Ops code without its git history |
| Video | Later (phase 7) |
| Design | Its own interface and logo in Atmors brand colours. Not a copy of makerzz or any other product |
| AI | Claude (Anthropic API) |
| Hosting | Vercel + a new Supabase project. Address `corvus.vercel.app` or `corvus.atmors.com` |

## 2. What comes from Ops, and what doesn't

Ops stays the agency's operations app. Corvus is marketing and sales. They share a starting point, not a database.

**Kept and reused**
- Sign-in, team, roles (admin, reviewer, member), invitations
- The review flow: draft → submitted → approved / changes requested (the state machine and its 50-case database parity test)
- Content: content people (each with a voice, pillars, audience, things to avoid, sample posts), the content calendar, the carousel editor and PDF export, images
- LinkedIn: Scout's drafting, reply reading and lead judgement
- Leads, outreach logs and metrics; Yung sync for email leads
- Notifications (in-app and push), audit log, AI usage metering
- Supabase with row level security, the tests (unit, database, end to end), CI and live checks

**Left in Ops (not copied)**
- Tasks, my work, daily plans, end-of-day reports, meetings, billing, public pricing and sign-up pages

**Changed**
- AI moves from Gemini to Claude (section 4)
- New name, design system, logo and colours

## 3. Modules

| Module | What it does | New or reused |
|---|---|---|
| **Brain** | Everything the AI needs to sound like you: voice profile, story bank, each client's brand doc, posts that performed, offers and case studies, and the external repos registry (`~/external/REGISTRY.md`). Searchable; every writer reads from it | New |
| **Studio** | Posts, hooks, carousels and graphics. Pick a person, a pillar and an idea, and get a draft in their voice | Reused from Ops content, on Claude |
| **Comments** | Paste a post (link or text), get 2–3 comment drafts in your voice, pick and copy | New |
| **Review** | Draft → review → approved, with change notes. Nothing goes anywhere until approved | Reused |
| **Calendar** | One calendar of planned and posted content per person | Reused |
| **Google sync** | On approval: add a row to the **Google Sheet content calendar**, save the final post as a **Google Doc** in a Drive "Ready to post" folder, and add a **Google Calendar** event at the posting time | New |
| **Publish** | Post to your own LinkedIn profile at the scheduled time, or mark a post as posted by hand | New |
| **Pipeline** (CRM) | Leads from comments, DMs (Scout) and email (Yung) in one list, with stages, deal value and next step | Extends Ops leads |
| **Results** | What each post did, which posts brought visitors (umami), leads and deals per post | New |
| **Video** | Launch videos and short clips (OpenMontage, supoclip, brag) | Later |

## 4. AI models

| Job | Model | Why |
|---|---|---|
| Writing posts, carousels, hooks; strategy | **Claude Opus 5.5** (`claude-opus-5-5`, $4 / $20 per million tokens) | Best writing quality; about 3 cents a post |
| Comment drafts, idea lists, tagging, lead scoring | **Claude Haiku 5.5** (`claude-haiku-5-5`, $0.10 / $0.50) | Fast and very cheap; volume jobs |

Expected cost at 100 posts and 1,000 comments a month: a few dollars. The Ops "one model per job" table and usage metering carry over, so the cost per person stays visible.

## 5. Connections and keys

| Service | What for | Who sets it up |
|---|---|---|
| Anthropic API | All AI writing | Yazan: `ant auth login` for local development; an API key in Vercel for the live app |
| Supabase (new project) | Database, sign-in, files | Yazan |
| Google Cloud project, one OAuth client | Sheets, Drive, Docs and Calendar APIs | Yazan, with Claude's step-by-step help |
| LinkedIn developer app | "Sign in with LinkedIn" + "Share on LinkedIn" to post to your own profile | Yazan |
| Vercel | Hosting | Already set up (same account as the portfolio) |
| umami Cloud | Visit tracking | Later (phase 6) |
| Apify | Finding posts to comment on, likers and commenters | Optional, later |

## 6. Limits we design around

- **LinkedIn's API** posts to your own profile. Company pages need LinkedIn's approval of the app. It **does not allow commenting on other people's posts or reading the feed**, so Corvus drafts comments and you post them yourself.
- **Reading LinkedIn through scrapers** (Apify, agent-reach) breaks LinkedIn's terms. If used, keep the volume low and use a spare account.
- **postiz** (for X, Instagram and more later) is AGPL: if Corvus is changed from it and offered to clients, the changes must be published.
- **Google tokens** are stored encrypted, per user, and can be revoked from Settings.

## 7. Build order

| Phase | Delivers | Done when |
|---|---|---|
| **0. Repo** | Private `yazaaaaan/corvus` from a clean copy of Ops; Ops-only modules removed; new Supabase and Vercel projects; CI green | The team can sign in to an empty Corvus |
| **1. Look** | Corvus design system: palette, type, logo (a raven mark), app shell | Every screen uses the new tokens |
| **2. Brain + Studio** | Brain pages; Gemini replaced with Claude (Opus for writing, Haiku for ideas); story bank and voice imported from `linkedin-memory` | A post drafted for Yazan sounds like Yazan |
| **3. Review + Google** | Approval flow on posts; Google sign-in; Sheet row, Drive Doc and Calendar event on approval | Approving a post fills the Sheet, Drive and Calendar on its own |
| **4. Comments** | Paste a post, get comment drafts, copy one | 20 minutes of daily commenting takes 5 |
| **5. Publish** | LinkedIn posting to your profile at the scheduled time | A post goes live without opening LinkedIn |
| **6. Pipeline + Results** | One lead list with stages and deal value; per-post results; umami | You can see which post brought which client |
| **7. Video** | OpenMontage, supoclip or makerzz | Later |

Each phase is tested (unit, database and end to end, as in Ops) before the next starts.

## 8. Open questions

1. **Brand colours:** use the Atmors banner palette from `linkedin-memory/portfolio-reference.md`, or a new palette for Corvus?
2. **Scout and Yung:** move them into Corvus (sales lives here), or keep them in Ops and only read their leads?
3. **Clients' content:** does the team also write clients' posts in Corvus from day one, or only Yazan's to start?
