# Security model

PRD §15: *"Security acceptance is mandatory before real operational data is entered."*
This document lists every control, where it lives, and how it is tested. Tags in code (`SEC-*`)
point back here.

## Threat model (internal tool)

| Threat | Primary control | Test |
|---|---|---|
| Member reads other members' tasks / other orgs' data by guessing IDs | RLS on every table; UUIDv4 ids; unauthorized ≡ not-found (no existence leak) | `tests/db/workflow.test.ts` › authorization boundaries |
| Member forges status/approval by calling the DB directly with their JWT | **No INSERT/UPDATE/DELETE grants** for `anon`/`authenticated`; only SECURITY DEFINER RPCs write | › "clients cannot write tables directly" |
| Self-approval / approval by non-reviewer | `approve_task` checks role and `assignee_id <> auth.uid()` | › "a reviewer cannot approve work assigned to themselves" |
| Rewriting history | `task_events`, `audit_log`, `daily_report_tasks`, `task_comments` append-only via triggers (incl. TRUNCATE), even for the owner | › "event history is append-only" |
| Historical report drift | Snapshot rows copied at close; versioned reopen | › daily report test |
| Deactivated user keeps access | Every helper checks `membership.status='active' AND profile.is_active` | › "a deactivated user loses access immediately" |
| Privilege escalation via service role | Service-role key server-only (`import 'server-only'`), used only by cron + post-authorization invite email; CI greps client bundles | CI step "No server secrets in client bundles" |
| Duplicate approvals/notifications from retries | Per-actor `request_id` idempotency + state check under `FOR UPDATE` lock | › idempotency suite |
| CSRF | Mutations require same-origin `Origin`/`Sec-Fetch-Site` **and** `application/json`; SameSite=Lax cookies | `tests/unit/security.test.ts`, e2e "cross-site POST is rejected" |
| XSS | React escaping, no `dangerouslySetInnerHTML`; strict CSP with per-request nonce + `strict-dynamic`; links restricted to `https://` in DB constraint and Zod | unit tests, e2e header test |
| Clickjacking | `frame-ancestors 'none'` + `X-Frame-Options: DENY` | e2e header test |
| Open redirect after login | `safeNextPath` allows only same-site relative paths | unit test |
| Malicious uploads | Private bucket; MIME allow-list + 10 MB in bucket config, Storage RLS, Zod, and `register_task_attachment` (verifies object exists and is owned by caller); filenames sanitized; downloads via 60 s signed URL with `Content-Disposition: attachment` | unit tests; verify on Supabase (release checklist) |
| CSV/formula injection in exports | `csvCell` prefixes `= + - @` | unit test |
| Account enumeration | Login response identical for unknown emails; `shouldCreateUser:false`; sign-ups disabled | manual |
| Brute force / floods | Supabase Auth rate limits; per-user API limiter (best-effort, per instance) | unit test |
| Error-message leakage | Only app-authored `OT*` messages reach clients; everything else is generic; logs carry code+message only | unit tests |
| Vulnerable dependencies | Exact pinned versions, `npm audit` in CI, Dependabot; Next pinned to 16.4.2 (fixes GHSA-2464-fhr4-w9xw, GHSA-673q-mjm6-r5xr, GHSA-p3m5-59mp-jv5r) | CI |
| Yung sync key stolen or guessed | 256-bit random key stored as SHA-256 only, org-scoped, revocable; the anon role can call only the three sync RPCs; 6 MB / row-count caps and a 15 s push floor | `tests/db/leads.test.ts` › sync key, push |
| Yung dashboard token or prospect PII leaking from the laptop | Sync script reads the token at runtime and sends it only to loopback (refuses a non-loopback `YUNG_URL`); logs counts only | `tests/db/yung-sync.test.ts` |
| Malicious email / reply text (prospects, scraped websites) | Rendered as plain text only (`PlainText`): no HTML, markdown or auto-linking; only `http(s)` links stored for websites and evidence | `tests/db/leads.test.ts` › cleans unsafe links |
| Members reading prospects' names, emails and email threads | Leads tables readable only by admins and reviewers (RLS via `app.my_org_roles()`); pages and nav limited to the same roles | `tests/db/leads.test.ts` › who can see leads |
| Calendly token leak / forged meetings | `CALENDLY_TOKEN` server-only, read-only GETs to `api.calendly.com` only; meetings written only by the service-role sync; users can only set a past meeting's outcome; meetings readable by admins/reviewers only | `tests/db/meetings.test.ts`, `tests/unit/meetings.test.ts` |
| Non-admin approves a Yung draft, or one that already went out | `decide_lead_outbox`: `app.require_admin` + mirrored status must be `pending_review`; OPS only queues intent and Yung re-checks | `tests/db/leads.test.ts` › decisions |
| Leaked secrets in git | `.env*` ignored; gitleaks in CI | CI |

## Database layer (the real security boundary)

* `app` schema (helpers) is **not exposed** through PostgREST (`config.toml: schemas = ["public"]`).
* All functions use `SET search_path = ''` and schema-qualified names (no search-path hijacking).
* `EXECUTE` revoked from `PUBLIC`/`anon` on every function; user RPCs granted to `authenticated` only;
  worker/bootstrap RPCs granted to `service_role` only.
* Error codes: `OT401/403/404/409/422` → mapped to HTTP in `lib/api/errors.ts`.

## Production configuration you must set in the Supabase dashboard

These mirror `supabase/config.toml` and are **not** applied by migrations:

1. Auth → **Disable sign-ups** (invite-only). Disable anonymous sign-ins.
2. Auth → URL configuration: Site URL = your HTTPS domain; redirect allow-list = `https://<domain>/auth/callback`, `https://<domain>/auth/confirm`.
3. Auth → Email templates (Magic link, Invite): use
   `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/` (invite: `type=invite`).
4. Auth → Providers → Email: set **Minimum password length = 10** (matches the app's policy) and,
   if your plan offers it, enable **leaked-password protection**. Passwords are optional per user
   (set in Settings after accepting an invite); one-time email links remain available as the
   fallback / "forgot password" path. Passwords are hashed and verified by Supabase Auth only.
5. API → exposed schemas: `public` only.
6. Storage → confirm bucket `task-attachments` is **private**.
7. Rotate the service-role key if it was ever pasted anywhere outside the hosting provider's secret store.
8. Put a WAF / platform rate limit (e.g. Vercel Firewall) in front of `/api/*` — the in-app limiter is per-instance.

## Known limitations (be honest)

* The in-memory rate limiter is per serverless instance — treat as defense in depth only.
* Deactivation blocks all data access immediately, but an existing JWT stays valid until expiry
  (1 h); it just can't read or do anything. Optionally also ban the user in Supabase Auth.
* Storage policies and realtime are exercised only against a real Supabase stack (e2e / release checklist),
  not in the PGlite suite.
* Retention policy is undefined (PRD §21) and must be decided before launch.
