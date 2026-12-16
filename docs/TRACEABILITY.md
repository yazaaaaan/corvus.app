# Requirements traceability

Every requirement in PRD v1.0 is tagged in code with its ID. Find all code for a requirement with:

```bash
grep -rn "FR-007" app lib components supabase tests      # or AC-05, SEC-RLS, ...
```

## Tag legend

| Prefix | Source |
|---|---|
| `FR-001…016` | PRD §6 Functional requirements |
| `AC-01…15` | PRD §20 Acceptance criteria |
| `SEC-*` | PRD §15 Security (AUTHN, AUTHZ, RLS, AUDIT, SECRETS, CSRF, XSS, HEADERS, INPUT, FILES, ERRORS, ABUSE, DEPS, IDEMPOTENCY, INTEGRITY) — see `docs/SECURITY.md` |
| `UX-*` | PRD §8 UX requirements (A11Y, STATES, CONFIRM, NEXT-ACTION, RESPONSIVE) |
| `RPT-*` | PRD §14 reporting (TZ, METRICS) |

## Functional requirements

| ID | Pri | Requirement | Implementation | Verified by |
|---|---|---|---|---|
| FR-001 | Must | Sign-in required | `proxy.ts`, `lib/auth/context.ts`, `app/login`, `app/auth/*`, `lib/api/handler.ts` | e2e "anonymous users are redirected"; db "anonymous callers get nothing" |
| FR-002 | Must | Invite / deactivate / roles | RPCs `invite_member`, `accept_invitation`, `set_member_role`, `set_member_status`; `app/(app)/team` | db "invitations & membership", "deactivated user loses access" |
| FR-003 | Must | Task creation with all fields | `create_task`, `update_task`; `components/tasks/task-form.tsx` | db "admin creates and assigns" |
| FR-004 | Must | Assignment history | `assign_task` → `task_events` (`previous_assignee_id`, `new_assignee_id`) | db "reassignment preserves previous owner" |
| FR-005 | Must | Execute: notes, links, attachments | `start_task`, `submit_task`, `add_task_comment`, `register_task_attachment` | db execution suite; e2e submit |
| FR-006 | Must | Reject invalid transitions; full history | state checks in every RPC; `lib/tasks/transitions.ts` | db "invalid transitions"; **db state-machine parity (50 cases)** |
| FR-007 | Must | Approve / request changes w/ feedback | `approve_task`, `request_changes`; `app/(app)/approvals` | db review suite; e2e |
| FR-008 | Must | Persisted in-app notifications | `app.notify` in same transaction; `notifications` + RLS | db "notifications visible only to recipient" |
| FR-009 | Must | Real-time dashboard updates | `components/layout/realtime-refresh.tsx`, realtime publication | e2e (manual on real stack) |
| FR-010 | Must | Audit trail, not rewritable | append-only triggers; `audit_log` | db "event history is append-only" |
| FR-011 | Must | Report from stored records + snapshot | `report_task_rows`, `metrics_for`, `close_daily_report`; `app/(app)/reports/[date]` | db daily report suite; e2e close day |
| FR-012 | Must | Carry-forward keeps history | `carry_forward_task`; close snapshots before applying | db "carry-forward preserved" |
| FR-013 | Should | Filter by date/status/priority/assignee | `app/(app)/tasks/page.tsx`, `GET /api/tasks` | manual |
| FR-014 | Should | Private attachments w/ limits | private bucket + Storage RLS + `register_task_attachment`; signed downloads | unit (schema); release checklist on Supabase |
| FR-015 | Should | Deadline reminders + retries | `enqueue_deadline_reminders`, outbox claim/complete, `/api/cron/notifications` | db "reminders deduplicated, deliveries retry" |
| FR-016 | Could | CSV/PDF export | CSV: `GET /api/reports/:date/export` (formula-injection safe). **PDF not implemented.** | unit CSV tests |

## Acceptance criteria

| ID | Criterion | Status | Evidence |
|---|---|---|---|
| AC-01 | Admin creates & assigns to active same-org member | ✅ automated | db + e2e |
| AC-02 | Assignment actor + server timestamp | ✅ automated | db |
| AC-03 | Access limited by role & org | ✅ automated | db authorization suite |
| AC-04 | Submission ≠ approval | ✅ automated | db + e2e |
| AC-05 | Reviewer approves / requests changes with feedback | ✅ automated | db + e2e |
| AC-06 | Each transition creates an audit event | ✅ automated | db event-sequence assertions |
| AC-07 | Notifications visible only to recipient | ✅ automated | db |
| AC-08 | Dashboard refreshes without client status override | ✅ by design | realtime → `router.refresh()`; no client writes |
| AC-09 | Report distinguishes approved / submitted / in-progress / not-started / overdue / cancelled | ✅ automated | db metrics assertions |
| AC-10 | Snapshot not rewritten by later changes | ✅ automated | db + e2e |
| AC-11 | Reopen only by authorized actor with reason | ✅ automated | db |
| AC-12 | Unauthorized ops & invalid transitions rejected by backend | ✅ automated | db (direct-SQL attacks) + e2e (API) |
| AC-13 | Works on desktop + mobile browsers | ⚠️ built responsive; e2e runs a phone project — run on a real stack | `playwright.config.ts` |
| AC-14 | Automated coverage of key workflow + authorization | ✅ | `npm test` + `npm run test:e2e` |
| AC-15 | Production config, backups, monitoring, recovery documented | ✅ documented; ⚠️ recovery drill not yet run | `docs/OPERATIONS.md` |

## PRD §17.2 required end-to-end scenarios

| Scenario | DB test | E2E |
|---|---|---|
| Create + assign; assignee & timestamp correct | ✅ | ✅ |
| Submit → submitted (not approved), reviewer notified | ✅ | ✅ |
| Request changes w/ feedback → member sees it → resubmit | ✅ | ✅ |
| Approve → approver + timestamp, member notified | ✅ | ✅ |
| Unauthorized approval / cross-org access rejected | ✅ | ✅ |
| Task crosses deadline → overdue represented | ✅ (`was_overdue`, metrics) | — |
| Close day → snapshot unchanged after later update | ✅ | partial |
| Repeated clicks / retries → no duplicate events or notifications | ✅ | — |
| Failed external notification doesn't undo task change | ✅ | — |
