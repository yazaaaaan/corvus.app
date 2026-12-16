# Operations runbook

Tags: **AC-15** (production configuration, backups, monitoring, recovery documented), PRD §18.

## Environments (PRD §18.1)

| | Development | Production |
|---|---|---|
| Supabase | `npm run db:start` (local Docker) | Separate Supabase project, separate keys |
| App | `npm run dev` | Vercel (or equivalent), HTTPS only |
| Secrets | `.env.local` (git-ignored) | Hosting provider env vars only |
| Migrations | `npm run db:reset` | `npm run db:push` from CI/maintainer after review |

Required production env vars: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `APP_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` (≥ 32 random chars, e.g. `openssl rand -hex 32`).
Optional: `NOTIFICATION_WEBHOOK_URL` (https) + `NOTIFICATION_WEBHOOK_SECRET` for email delivery.

## Release checklist (PRD §18.2)

- [ ] Production domain + HTTPS configured; `APP_URL` matches exactly.
- [ ] Supabase dashboard settings applied (see `docs/SECURITY.md` → "Production configuration").
- [ ] `npm run db:push`; confirm migration list in Supabase matches `supabase/migrations`.
- [ ] RLS review: log in as a real admin, reviewer and member; confirm the member sees only own tasks and cannot open `/dashboard`, `/reports`, `/approvals`.
- [ ] Private attachments: upload as member; open the download link signed-out and as another member → must fail.
- [ ] Walk the workflow: create → assign → start → submit → request changes → resubmit → approve → close day → change a task → confirm snapshot unchanged.
- [ ] `npm run test:e2e` against staging.
- [ ] Error monitoring enabled (host logs; optional Sentry). Grep logs for tokens/keys — none should appear.
- [ ] Backups + PITR confirmed for the plan; recovery procedure below rehearsed once.
- [ ] Vercel Cron active for `/api/cron/notifications` with `CRON_SECRET` set.
- [ ] Pilot with 2–3 team members for a week before relying on it daily.

## Backups & recovery

* Use Supabase's daily backups at minimum; enable **Point-in-Time Recovery** for production if the plan allows.
* Attachments live in Storage, which is **not** covered by database backups — schedule a periodic copy of
  the `task-attachments` bucket from a secure machine (Supabase CLI `supabase storage` commands or a small
  service-role script); verify the exact command against your CLI version.
* **Recovery drill (quarterly):** restore the latest backup into a scratch project → run `npm run db:push`
  (should be a no-op) → point a preview deployment at it → log in and open yesterday's closed report →
  verify task counts match production. Record date + result here.

| Drill date | Backup used | Result | By |
|---|---|---|---|
| _not yet run_ | | | |

## Monitoring (PRD §18.3)

* App errors: hosting logs (`[api]` and `[cron]` prefixes). Logged fields: method, path, DB error code, message — never bodies/cookies/tokens.
* Failed deliveries: `select status, count(*) from notification_deliveries group by 1;` — investigate `failed`.
* Cron health: the cron response JSON reports `reminders`, `delivered`, `failed`.
* Access review: on every join/leave, check **Team**; deactivate leavers the same day.
* Dependencies: Dependabot PRs weekly; CI fails on high-severity production advisories.

## Data retention (decision required — PRD §21)

Not yet defined. Propose and record here before launch, e.g. events/reports kept indefinitely
(they are the audit trail), attachments kept 2 years, deactivated users' profiles kept for history.
