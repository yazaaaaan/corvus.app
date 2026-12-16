// Database-level workflow + authorization tests (run against real Postgres via PGlite).
// Tags: AC-01..AC-12, PRD §17.2 required scenarios
import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createDb, expectCode, type Db } from './harness'

let db: Db
let s: Awaited<ReturnType<Db['seedOrg']>>
type Task = { id: string; status: string; assignee_id: string | null; approved_at: string | null; approved_by: string | null; version: number; planned_date: string }

const today = () => new Date().toISOString().slice(0, 10)

async function newTask(assignee?: string, extra: { due?: string; date?: string } = {}) {
  const [t] = await db.as<Task>(s.admin,
    `select * from public.create_task(p_organization_id => $1, p_title => $2, p_planned_date => $3, p_assignee_id => $4, p_due_at => $5)`,
    [s.orgId, 'Ship landing page', extra.date ?? today(), assignee ?? null, extra.due ?? null])
  return t
}
const call = (who: Parameters<Db['as']>[0], fn: string, args: string, params: unknown[]) =>
  db.as<Task>(who, `select * from public.${fn}(${args})`, params).then((r) => r[0])

beforeAll(async () => {
  db = await createDb()
  s = await db.seedOrg()
}, 60_000)

describe('assignment (AC-01, AC-02, FR-004)', () => {
  it('admin creates and assigns; actor + server timestamp recorded', async () => {
    const t = await newTask(s.member.id)
    expect(t.status).toBe('assigned')
    expect(t.assignee_id).toBe(s.member.id)
    const events = await db.sql<{ event_type: string; actor_id: string; created_at: Date; metadata: Record<string, unknown> }>(
      `select event_type, actor_id, created_at, metadata from public.task_events where task_id = $1 order by created_at`, [t.id])
    expect(events.map((e) => e.event_type)).toEqual(['created', 'assigned'])
    expect(events[1].actor_id).toBe(s.admin.id)
    expect(events[1].metadata).toMatchObject({ previous_assignee_id: null, new_assignee_id: s.member.id })
    const [n] = await db.as<{ type: string }>(s.member, `select type from public.notifications where task_id = $1`, [t.id])
    expect(n.type).toBe('task_assigned')
  })

  it('reassignment preserves previous owner in history and notifies both', async () => {
    const t = await newTask(s.member.id)
    await call(s.admin, 'assign_task', '$1, $2', [t.id, s.member2.id])
    const [ev] = await db.sql<{ metadata: Record<string, unknown> }>(
      `select metadata from public.task_events where task_id = $1 and event_type = 'reassigned'`, [t.id])
    expect(ev.metadata).toMatchObject({ previous_assignee_id: s.member.id, new_assignee_id: s.member2.id })
    const types = await db.sql<{ type: string }>(`select type from public.notifications where task_id = $1 order by created_at`, [t.id])
    expect(types.map((x) => x.type)).toEqual(['task_assigned', 'task_assigned', 'task_unassigned'])
  })

  it('members cannot create or assign tasks', async () => {
    await expectCode(db.as(s.member, `select public.create_task($1, 'x', current_date)`, [s.orgId]), 'OT403')
    const t = await newTask()
    await expectCode(call(s.member, 'assign_task', '$1, $2', [t.id, s.member.id]), 'OT404') // cannot even see it
  })

  it('rejects assignment to a deactivated member or outsider', async () => {
    const outsider = await db.createUser('outsider@else.test')
    await expectCode(newTask(outsider.id), 'OT422')
  })

  it('rejects a deadline before the planned date', async () => {
    await expectCode(newTask(s.member.id, { date: '2030-01-10', due: '2030-01-09T10:00:00Z' }), 'OT422')
  })
})

describe('execution → review loop (AC-04, AC-05, AC-06)', () => {
  it('submission is not approval; admins and reviewers are notified in-app', async () => {
    const t = await newTask(s.member.id)
    await call(s.member, 'start_task', '$1', [t.id])
    const sub = await call(s.member, 'submit_task', '$1, $2, $3', [t.id, 'done', 'https://example.com/pr/1'])
    expect(sub.status).toBe('submitted')
    expect(sub.approved_at).toBeNull()
    const notified = await db.sql<{ recipient_id: string }>(
      `select recipient_id from public.notifications where task_id = $1 and type = 'task_submitted'`, [t.id])
    expect(notified.map((n) => n.recipient_id).sort()).toEqual([s.admin.id, s.reviewer.id].sort())
  })

  it('an admin submitting their own work is alerted too; a reviewer is not', async () => {
    const recipients = async (assignee: typeof s.admin) => {
      const t = await newTask(assignee.id)
      await call(assignee, 'submit_task', '$1', [t.id])
      const rows = await db.sql<{ recipient_id: string }>(
        `select recipient_id from public.notifications where task_id = $1 and type = 'task_submitted'`, [t.id])
      return rows.map((n) => n.recipient_id).sort()
    }
    expect(await recipients(s.admin)).toEqual([s.admin.id, s.reviewer.id].sort())
    expect(await recipients(s.reviewer)).toEqual([s.admin.id])
  })

  it('request changes requires feedback; member sees it and can resubmit', async () => {
    const t = await newTask(s.member.id)
    await call(s.member, 'submit_task', '$1', [t.id])
    await expectCode(call(s.admin, 'request_changes', '$1, $2', [t.id, '   ']), 'OT422')
    const back = await call(s.admin, 'request_changes', '$1, $2', [t.id, 'Add mobile screenshots'])
    expect(back.status).toBe('changes_requested')
    const [n] = await db.as<{ payload: { feedback: string } }>(s.member,
      `select payload from public.notifications where task_id = $1 and type = 'changes_requested'`, [t.id])
    expect(n.payload.feedback).toBe('Add mobile screenshots')
    await expectCode(call(s.member, 'submit_task', '$1', [t.id]), 'OT409') // must resume first (PRD §7.2)
    await call(s.member, 'start_task', '$1', [t.id])
    const again = await call(s.member, 'submit_task', '$1', [t.id])
    expect(again.status).toBe('submitted')
    const evs = await db.sql<{ event_type: string }>(`select event_type from public.task_events where task_id = $1 order by created_at`, [t.id])
    expect(evs.map((e) => e.event_type)).toEqual(['created', 'assigned', 'submitted', 'changes_requested', 'resumed', 'submitted'])
  })

  it('approve records approver + server timestamp and notifies assignee', async () => {
    const t = await newTask(s.member.id)
    await call(s.member, 'submit_task', '$1', [t.id])
    const ok = await call(s.admin, 'approve_task', '$1', [t.id])
    expect(ok.status).toBe('approved')
    expect(ok.approved_by).toBe(s.admin.id)
    expect(ok.approved_at).not.toBeNull()
    const [n] = await db.as<{ type: string }>(s.member, `select type from public.notifications where task_id = $1 and type = 'task_approved'`, [t.id])
    expect(n).toBeTruthy()
  })

  it('reopen requires reason and clears approval fields but keeps history', async () => {
    const t = await newTask(s.member.id)
    await call(s.member, 'submit_task', '$1', [t.id])
    await call(s.admin, 'approve_task', '$1', [t.id])
    await expectCode(call(s.admin, 'reopen_task', `$1, 'in_progress', ''`, [t.id]), 'OT422')
    const r = await call(s.admin, 'reopen_task', `$1, 'changes_requested', 'Wrong file attached'`, [t.id])
    expect(r.status).toBe('changes_requested')
    expect(r.approved_at).toBeNull()
    const [ev] = await db.sql<{ metadata: { previous_approved_by: string } }>(
      `select metadata from public.task_events where task_id = $1 and event_type = 'reopened'`, [t.id])
    expect(ev.metadata.previous_approved_by).toBe(s.admin.id)
  })

  it('invalid transitions are rejected (AC-12)', async () => {
    const t = await newTask(s.member.id)
    await expectCode(call(s.admin, 'approve_task', '$1', [t.id]), 'OT409')             // not submitted
    await expectCode(call(s.admin, 'reopen_task', `$1, 'in_progress', 'x'`, [t.id]), 'OT409')
    await call(s.admin, 'cancel_task', `$1, 'Deprioritized'`, [t.id])
    await expectCode(call(s.member, 'start_task', '$1', [t.id]), 'OT409')
    await expectCode(call(s.admin, 'cancel_task', `$1, 'again'`, [t.id]), 'OT409')
  })
})

describe('authorization boundaries (AC-03, AC-07, AC-12, §3.2)', () => {
  it('a member cannot approve — not even their own work', async () => {
    const t = await newTask(s.member.id)
    await call(s.member, 'submit_task', '$1', [t.id])
    await expectCode(call(s.member, 'approve_task', '$1', [t.id]), 'OT403')
  })

  it('an admin can review work assigned to themselves', async () => {
    const t = await newTask(s.admin.id)
    await call(s.admin, 'submit_task', '$1', [t.id])
    const back = await call(s.admin, 'request_changes', `$1, 'tighten it up'`, [t.id])
    expect(back.status).toBe('changes_requested')
    await call(s.admin, 'start_task', '$1', [t.id])
    await call(s.admin, 'submit_task', '$1', [t.id])
    const ok = await call(s.admin, 'approve_task', '$1', [t.id])
    expect(ok.status).toBe('approved')
    expect(ok.approved_by).toBe(s.admin.id)
  })

  it('overdue work is approved with the time it was actually approved', async () => {
    const t = await newTask(s.admin.id)
    await db.sql(`update public.tasks set due_at = now() - interval '1 day' where id = $1`, [t.id])
    await call(s.admin, 'submit_task', '$1', [t.id])
    const ok = await call(s.admin, 'approve_task', '$1', [t.id])
    expect(ok.status).toBe('approved')
    expect(Date.now() - new Date(ok.approved_at!).getTime()).toBeLessThan(60_000)
  })

  it('reviewers review others but not their own work, and see every task', async () => {
    const own = await newTask(s.reviewer.id)
    await call(s.reviewer, 'submit_task', '$1', [own.id])
    await expectCode(call(s.reviewer, 'approve_task', '$1', [own.id]), 'OT403')
    const other = await newTask(s.member.id)
    await call(s.member, 'submit_task', '$1', [other.id])
    const ok = await call(s.reviewer, 'approve_task', '$1', [other.id])
    expect(ok.approved_by).toBe(s.reviewer.id)
    const seen = await db.as<{ id: string }>(s.reviewer, `select id from public.tasks`)
    expect(seen.map((r) => r.id)).toEqual(expect.arrayContaining([own.id, other.id]))
    await db.as(s.reviewer, `select public.get_report_preview($1, current_date)`, [s.orgId])
  })

  it('only the assignee can start/submit', async () => {
    const t = await newTask(s.member.id)
    await expectCode(call(s.member2, 'submit_task', '$1', [t.id]), 'OT404')  // not visible to member2
    await expectCode(call(s.admin, 'submit_task', '$1', [t.id]), 'OT403')
  })

  it('members only read their own tasks; admins read all in org', async () => {
    const mine = await newTask(s.member.id)
    const theirs = await newTask(s.member2.id)
    const visible = await db.as<{ id: string }>(s.member, `select id from public.tasks`)
    const ids = visible.map((r) => r.id)
    expect(ids).toContain(mine.id)
    expect(ids).not.toContain(theirs.id)
    const evs = await db.as(s.member, `select * from public.task_events where task_id = $1`, [theirs.id])
    expect(evs).toHaveLength(0)
    const all = await db.as<{ id: string }>(s.admin, `select id from public.tasks`)
    expect(all.map((r) => r.id)).toEqual(expect.arrayContaining([mine.id, theirs.id]))
  })

  it('cross-organization access is impossible', async () => {
    const other = await db.seedOrg('Globex', 'UTC')
    const t = await newTask(s.member.id)
    expect(await db.as(other.admin, `select * from public.tasks where id = $1`, [t.id])).toHaveLength(0)
    expect(await db.as(other.admin, `select * from public.organizations where id = $1`, [s.orgId])).toHaveLength(0)
    expect(await db.as(other.admin, `select * from public.notifications where task_id = $1`, [t.id])).toHaveLength(0)
    await expectCode(call(other.admin, 'approve_task', '$1', [t.id]), 'OT404')
    await expectCode(call(other.admin, 'assign_task', '$1, $2', [t.id, other.member.id]), 'OT404')
    // Forging another org id on create is rejected.
    await expectCode(db.as(other.admin, `select public.create_task($1, 'x', current_date)`, [s.orgId]), 'OT403')
  })

  it('notifications are visible only to their recipient', async () => {
    const t = await newTask(s.member.id)
    const [n] = await db.sql<{ id: string }>(`select id from public.notifications where task_id = $1`, [t.id])
    expect(await db.as(s.member2, `select * from public.notifications where id = $1`, [n.id])).toHaveLength(0)
    expect(await db.as(s.admin, `select * from public.notifications where id = $1`, [n.id])).toHaveLength(0)
    await expectCode(db.as(s.member2, `select public.mark_notification_read($1)`, [n.id]), 'OT404')
    await db.as(s.member, `select public.mark_notification_read($1)`, [n.id])
  })

  it('clients cannot write tables directly or alter privileged fields', async () => {
    const t = await newTask(s.member.id)
    await expectCode(db.as(s.member, `update public.tasks set status = 'approved' where id = $1`, [t.id]), '42501')
    await expectCode(db.as(s.admin, `update public.tasks set approved_at = now() where id = $1`, [t.id]), '42501')
    await expectCode(db.as(s.admin, `insert into public.task_events (organization_id, task_id, actor_id, event_type) values ($1, $2, $3, 'approved')`,
      [s.orgId, t.id, s.admin.id]), '42501')
    await expectCode(db.as(s.admin, `delete from public.task_events where task_id = $1`, [t.id]), '42501')
    await expectCode(db.as(s.member, `update public.memberships set role = 'admin' where user_id = $1`, [s.member.id]), '42501')
    await expectCode(db.as(s.member, `select * from public.notification_deliveries`), '42501')
  })

  it('event history is append-only even for the database owner (FR-010)', async () => {
    const t = await newTask(s.member.id)
    await expectCode(db.sql(`update public.task_events set event_type = 'approved' where task_id = $1`, [t.id]), 'OT403')
    await expectCode(db.sql(`delete from public.task_events where task_id = $1`, [t.id]), 'OT403')
  })

  it('anonymous callers get nothing', async () => {
    expect(await db.as('anon', `select * from public.tasks`).catch((e) => e.code)).toBe('42501')
    await expectCode(db.as('anon', `select public.create_task($1, 'x', current_date)`, [s.orgId]), '42501')
  })

  it('service-role-only functions are not callable by users', async () => {
    await expectCode(db.as(s.admin, `select * from public.claim_notification_deliveries(10)`), '42501')
    await expectCode(db.as(s.admin, `select public.bootstrap_organization('x', 'UTC', $1)`, [s.admin.id]), '42501')
  })

  it('a deactivated user loses access immediately', async () => {
    const o = await db.seedOrg('Initech', 'UTC')
    const [t] = await db.as<Task>(o.admin, `select * from public.create_task(p_organization_id => $1, p_title => 'x', p_planned_date => current_date, p_assignee_id => $2)`, [o.orgId, o.member.id])
    await db.as(o.admin, `select public.set_member_status($1, $2, 'deactivated')`, [o.orgId, o.member.id])
    expect(await db.as(o.member, `select * from public.tasks`)).toHaveLength(0)
    await expectCode(call(o.member, 'start_task', '$1', [t.id]), 'OT404')
    // last admin cannot be removed or demoted
    await expectCode(db.as(o.admin, `select public.set_member_role($1, $2, 'member')`, [o.orgId, o.admin.id]), 'OT409')
    await expectCode(db.as(o.admin, `select public.set_member_status($1, $2, 'deactivated')`, [o.orgId, o.admin.id]), 'OT409')
  })
})

describe('idempotency (PRD §7.3, §17.2 duplicate requests)', () => {
  it('a retried approval with the same request id is a no-op', async () => {
    const t = await newTask(s.member.id)
    await call(s.member, 'submit_task', '$1', [t.id])
    const rid = randomUUID()
    await call(s.admin, 'approve_task', '$1, $2, $3', [t.id, '', rid])
    const again = await call(s.admin, 'approve_task', '$1, $2, $3', [t.id, '', rid])
    expect(again.status).toBe('approved')
    const [{ c }] = await db.sql<{ c: number }>(`select count(*)::int c from public.task_events where task_id = $1 and event_type = 'approved'`, [t.id])
    expect(c).toBe(1)
    const [{ n }] = await db.sql<{ n: number }>(`select count(*)::int n from public.notifications where task_id = $1 and type = 'task_approved'`, [t.id])
    expect(n).toBe(1)
    // A second click with a new request id is rejected, not duplicated.
    await expectCode(call(s.admin, 'approve_task', '$1, $2, $3', [t.id, '', randomUUID()]), 'OT409')
  })

  it('a retried create with the same request id returns the same task', async () => {
    const rid = randomUUID()
    const q = `select * from public.create_task(p_organization_id => $1, p_title => 'Dup', p_planned_date => current_date, p_request_id => $2)`
    const [a] = await db.as<Task>(s.admin, q, [s.orgId, rid])
    const [b] = await db.as<Task>(s.admin, q, [s.orgId, rid])
    expect(a.id).toBe(b.id)
  })

  it('stale edits are rejected via version check', async () => {
    const t = await newTask()
    const q = `select * from public.update_task($1, 'New', current_date, '', '', '', 'high', null, $2)`
    await db.as(s.admin, q, [t.id, t.version])
    await expectCode(db.as(s.admin, q, [t.id, t.version]), 'OT409')
  })
})

describe('daily report (AC-09, AC-10, AC-11, FR-011, FR-012)', () => {
  it('snapshot is frozen; carry-forward preserved; reopen needs reason', async () => {
    const o = await db.seedOrg('Hooli', 'UTC')
    const date = '2026-01-15'
    const mk = async (title: string, due: string | null) =>
      (await db.as<Task>(o.admin, `select * from public.create_task(p_organization_id => $1, p_title => $2, p_planned_date => $3, p_assignee_id => $4, p_due_at => $5)`,
        [o.orgId, title, date, o.member.id, due]))[0]
    const approved = await mk('A approved', '2026-01-15T18:00:00Z')
    const submitted = await mk('B submitted', '2026-01-15T18:00:00Z')
    const late = await mk('C late', '2026-01-15T10:00:00Z')
    const cancelled = await mk('D cancelled', null)
    await call(o.member, 'submit_task', '$1', [approved.id])
    await call(o.admin, 'approve_task', '$1', [approved.id])
    await call(o.member, 'submit_task', '$1', [submitted.id])
    await call(o.member, 'start_task', '$1', [late.id])
    await call(o.admin, 'cancel_task', `$1, 'n/a'`, [cancelled.id])

    // Admins and reviewers can preview; only admins close.
    const [{ get_report_preview: preview }] = await db.as<{ get_report_preview: { metrics: Record<string, number> } }>(
      o.admin, `select public.get_report_preview($1, $2)`, [o.orgId, date])
    expect(preview.metrics).toMatchObject({ planned: 4, denominator: 3, approved: 1, submitted_pending: 1, in_progress: 1, overdue: 1, cancelled: 1 })
    await db.as(o.reviewer, `select public.get_report_preview($1, $2)`, [o.orgId, date])
    await expectCode(db.as(o.reviewer, `select public.close_daily_report($1, $2)`, [o.orgId, date]), 'OT403')
    await expectCode(db.as(o.member, `select public.get_report_preview($1, $2)`, [o.orgId, date]), 'OT403')

    // Carry-forward of a finished task is rejected.
    await expectCode(db.as(o.admin, `select public.close_daily_report($1, $2, '', '', '', $3)`,
      [o.orgId, date, JSON.stringify([{ task_id: approved.id, date: '2026-01-16' }])]), 'OT422')

    const [rpt] = await db.as<{ id: string; status: string; version: number; metrics: Record<string, number> }>(o.admin,
      `select * from public.close_daily_report($1, $2, 'Good day', 'Waiting on API keys', '', $3)`,
      [o.orgId, date, JSON.stringify([{ task_id: late.id, date: '2026-01-16' }])])
    expect(rpt.status).toBe('closed')
    expect(rpt.metrics).toMatchObject({ carried_forward: 1, approved: 1, overdue: 1 })

    // Later task changes do not rewrite the snapshot.
    await call(o.admin, 'approve_task', '$1', [submitted.id])
    const snap = await db.as<{ task_id: string; end_of_day_status: string; planned_date: string; carry_forward_date: string | null }>(
      o.admin, `select task_id, end_of_day_status, planned_date::text, carry_forward_date::text from public.daily_report_tasks where report_id = $1`, [rpt.id])
    expect(snap.find((r) => r.task_id === submitted.id)?.end_of_day_status).toBe('submitted')
    const lateSnap = snap.find((r) => r.task_id === late.id)!
    expect(lateSnap.planned_date).toBe(date)
    expect(lateSnap.carry_forward_date).toBe('2026-01-16')
    const [live] = await db.sql<{ planned_date: string; status: string }>(`select planned_date::text, status from public.tasks where id = $1`, [late.id])
    expect(live).toEqual({ planned_date: '2026-01-16', status: 'in_progress' }) // lifecycle status untouched

    // Snapshot rows are immutable.
    await expectCode(db.sql(`update public.daily_report_tasks set end_of_day_status = 'approved' where report_id = $1`, [rpt.id]), 'OT403')
    // Members cannot see reports at all.
    expect(await db.as(o.member, `select * from public.daily_reports`)).toHaveLength(0)
    // Closing twice conflicts; reopening needs admin + reason, and is audited.
    await expectCode(db.as(o.admin, `select public.close_daily_report($1, $2)`, [o.orgId, date]), 'OT409')
    await expectCode(db.as(o.admin, `select public.reopen_daily_report($1, '')`, [rpt.id]), 'OT422')
    await expectCode(db.as(o.member, `select public.reopen_daily_report($1, 'x')`, [rpt.id]), 'OT404')
    await db.as(o.admin, `select public.reopen_daily_report($1, 'Late approval correction')`, [rpt.id])
    const [audit] = await db.sql<{ metadata: { reason: string } }>(
      `select metadata from public.audit_log where entity_id = $1 and action = 'report.reopened'`, [rpt.id])
    expect(audit.metadata.reason).toBe('Late approval correction')
    // Re-close creates version 2; version 1 snapshot is retained.
    const [v2] = await db.as<{ version: number }>(o.admin, `select * from public.close_daily_report($1, $2)`, [o.orgId, date])
    expect(v2.version).toBe(2)
    const [{ c }] = await db.sql<{ c: number }>(`select count(*)::int c from public.daily_report_tasks where report_id = $1 and report_version = 1`, [rpt.id])
    expect(c).toBe(4)
  })

  it('cannot close a future date', async () => {
    await expectCode(db.as(s.admin, `select public.close_daily_report($1, current_date + 5)`, [s.orgId]), 'OT422')
  })
})

describe('invitations & membership (FR-002)', () => {
  it('only the invited, verified email can accept', async () => {
    const [inv] = await db.as<{ id: string }>(s.admin, `select * from public.invite_member($1, 'New.Hire@Acme.test', 'member')`, [s.orgId])
    const stranger = await db.createUser('stranger@acme.test')
    await expectCode(db.as(stranger, `select public.accept_invitation($1)`, [inv.id]), 'OT404')
    const hire = await db.createUser('new.hire@acme.test')
    await db.as(hire, `select public.accept_invitation($1)`, [inv.id])
    await expectCode(db.as(hire, `select public.accept_invitation($1)`, [inv.id]), 'OT409')
    const [m] = await db.sql<{ role: string }>(`select role from public.memberships where user_id = $1`, [hire.id])
    expect(m.role).toBe('member')
  })

  it('a deactivated member can be removed from the list, and invited back', async () => {
    const o = await db.seedOrg('Removals', 'UTC')
    const [t] = await db.as<Task>(o.admin, `select * from public.create_task(p_organization_id => $1, p_title => 'kept', p_planned_date => current_date, p_assignee_id => $2)`, [o.orgId, o.member.id])
    await expectCode(db.as(o.admin, `select public.remove_member($1, $2)`, [o.orgId, o.member.id]), 'OT409') // still active
    await db.as(o.admin, `select public.set_member_status($1, $2, 'deactivated')`, [o.orgId, o.member.id])
    await expectCode(db.as(o.reviewer, `select public.remove_member($1, $2)`, [o.orgId, o.member.id]), 'OT403')
    await db.as(o.admin, `select public.remove_member($1, $2)`, [o.orgId, o.member.id])
    const [m] = await db.sql<{ removed_at: string | null }>(`select removed_at from public.memberships where organization_id = $1 and user_id = $2`, [o.orgId, o.member.id])
    expect(m.removed_at).not.toBeNull()
    expect(await db.sql(`select id from public.tasks where id = $1`, [t.id])).toHaveLength(1) // history kept
    await expectCode(db.as(o.admin, `select public.set_member_status($1, $2, 'active')`, [o.orgId, o.member.id]), 'OT404')
    // Inviting the same email brings the old membership back.
    const [{ email }] = await db.sql<{ email: string }>(`select email from public.profiles where user_id = $1`, [o.member.id])
    const [inv] = await db.as<{ id: string }>(o.admin, `select * from public.invite_member($1, $2, 'reviewer')`, [o.orgId, email])
    await db.as(o.member, `select public.accept_invitation($1)`, [inv.id])
    const [back] = await db.sql<{ status: string; role: string; removed_at: string | null }>(`select status, role, removed_at from public.memberships where organization_id = $1 and user_id = $2`, [o.orgId, o.member.id])
    expect(back).toEqual({ status: 'active', role: 'reviewer', removed_at: null })
  })

  it('a deactivated member can be invited back without being removed first', async () => {
    const o = await db.seedOrg('Comeback', 'UTC')
    const [{ email }] = await db.sql<{ email: string }>(`select email from public.profiles where user_id = $1`, [o.member.id])
    await expectCode(db.as(o.admin, `select public.invite_member($1, $2, 'member')`, [o.orgId, email]), 'OT409') // still active
    await db.as(o.admin, `select public.set_member_status($1, $2, 'deactivated')`, [o.orgId, o.member.id])
    const [inv] = await db.as<{ id: string }>(o.admin, `select * from public.invite_member($1, $2, 'reviewer')`, [o.orgId, email])
    await db.as(o.member, `select public.accept_invitation($1)`, [inv.id])
    const [m] = await db.sql<{ status: string; role: string }>(`select status, role from public.memberships where organization_id = $1 and user_id = $2`, [o.orgId, o.member.id])
    expect(m).toEqual({ status: 'active', role: 'reviewer' })
  })

  it('members cannot invite or escalate', async () => {
    await expectCode(db.as(s.member, `select public.invite_member($1, 'x@y.z', 'admin')`, [s.orgId]), 'OT403')
    await expectCode(db.as(s.member, `select public.set_member_role($1, $2, 'admin')`, [s.orgId, s.member.id]), 'OT403')
  })
})

describe('team owner manages people (FR-002)', () => {
  it('only the owner adds, re-roles, deactivates or removes people; other admins keep reviewing', async () => {
    const o = await db.seedOrg('Owned', 'UTC')
    const otherAdmin = await db.createUser(`admin2-${randomUUID().slice(0, 8)}@owned.test`)
    await db.sql(`insert into public.memberships (organization_id, user_id, role) values ($1, $2, 'admin')`, [o.orgId, otherAdmin.id])
    // Whoever starts a company owns it.
    expect((await db.sql<{ owner_id: string }>(`select owner_id from public.organizations where id = $1`, [o.orgId]))[0].owner_id).toBe(o.admin.id)
    {
      const [{ can }] = await db.as<{ can: boolean }>(o.admin, `select public.can_manage_team($1) as can`, [o.orgId])
      const [{ can: cannot }] = await db.as<{ can: boolean }>(otherAdmin, `select public.can_manage_team($1) as can`, [o.orgId])
      expect([can, cannot]).toEqual([true, false])

      await expectCode(db.as(otherAdmin, `select public.invite_member($1, 'new@owned.test', 'member')`, [o.orgId]), 'OT403')
      await expectCode(db.as(otherAdmin, `select public.set_member_role($1, $2, 'reviewer')`, [o.orgId, o.member.id]), 'OT403')
      await expectCode(db.as(otherAdmin, `select public.set_member_status($1, $2, 'deactivated')`, [o.orgId, o.member.id]), 'OT403')
      const [inv] = await db.as<{ id: string }>(o.admin, `select * from public.invite_member($1, 'new@owned.test', 'member')`, [o.orgId])
      await expectCode(db.as(otherAdmin, `select public.revoke_invitation($1)`, [inv.id]), 'OT403')
      await db.as(o.admin, `select public.revoke_invitation($1)`, [inv.id])

      // The owner can't demote themselves; other admins still review work.
      await expectCode(db.as(o.admin, `select public.set_member_role($1, $2, 'member')`, [o.orgId, o.admin.id]), 'OT409')
      const [t] = await db.as<Task>(o.admin, `select * from public.create_task(p_organization_id => $1, p_title => 'owned', p_planned_date => current_date, p_assignee_id => $2)`, [o.orgId, o.member.id])
      await db.as(o.member, `select public.submit_task($1)`, [t.id])
      const [done] = await db.as<Task>(otherAdmin, `select * from public.approve_task($1)`, [t.id])
      expect(done.status).toBe('approved')
    }
  })

  it('each company has its own owner; ownership is handed over only by the owner, to an active admin', async () => {
    const a = await db.seedOrg('Company A', 'UTC')
    const b = await db.seedOrg('Company B', 'UTC')
    // A's owner has no say in B.
    await expectCode(db.as(a.admin, `select public.invite_member($1, 'x@b.test', 'member')`, [b.orgId]), 'OT403')
    const [{ can }] = await db.as<{ can: boolean }>(a.admin, `select public.can_manage_team($1) as can`, [b.orgId])
    expect(can).toBe(false)

    const admin2 = await db.createUser(`admin2-${randomUUID().slice(0, 8)}@a.test`)
    await db.sql(`insert into public.memberships (organization_id, user_id, role) values ($1, $2, 'admin')`, [a.orgId, admin2.id])
    await expectCode(db.as(admin2, `select public.transfer_team_ownership($1, $2)`, [a.orgId, admin2.id]), 'OT403')
    await expectCode(db.as(a.admin, `select public.transfer_team_ownership($1, $2)`, [a.orgId, a.member.id]), 'OT422')
    await db.as(a.admin, `select public.transfer_team_ownership($1, $2)`, [a.orgId, admin2.id])
    const [{ can: now }] = await db.as<{ can: boolean }>(admin2, `select public.can_manage_team($1) as can`, [a.orgId])
    const [{ can: before }] = await db.as<{ can: boolean }>(a.admin, `select public.can_manage_team($1) as can`, [a.orgId])
    expect([now, before]).toEqual([true, false])

    // No owner set: any admin manages people (as before).
    await db.sql(`update public.organizations set owner_id = null where id = $1`, [a.orgId])
    const [{ can: any }] = await db.as<{ can: boolean }>(a.admin, `select public.can_manage_team($1) as can`, [a.orgId])
    expect(any).toBe(true)
  })
})

describe('reminders & outbox (FR-015, §13 delivery design)', () => {
  it('reminders are deduplicated and deliveries retry with backoff', async () => {
    await db.sql(`update public.profiles set notify_email = true where user_id = $1`, [s.member2.id])
    // Earlier tests queue deliveries too (email is on by default); start from an empty queue.
    await db.sql(`update public.notification_deliveries set status = 'delivered'`)
    const soon = new Date(Date.now() + 30 * 60_000).toISOString()
    const t = await newTask(s.member2.id, { due: soon })
    await db.as('service_role', `select public.enqueue_deadline_reminders(120)`)
    await db.as('service_role', `select public.enqueue_deadline_reminders(120)`)
    const [{ c }] = await db.sql<{ c: number }>(
      `select count(*)::int c from public.notifications where task_id = $1 and type = 'deadline_approaching'`, [t.id])
    expect(c).toBe(1)

    const claimed = await db.as<{ delivery_id: string }>('service_role', `select * from public.claim_notification_deliveries(50)`)
    expect(claimed.length).toBeGreaterThan(0)
    // Claimed rows are locked from a concurrent worker.
    expect(await db.as('service_role', `select * from public.claim_notification_deliveries(50)`)).toHaveLength(0)
    await db.as('service_role', `select public.complete_notification_delivery($1, false, 'SMTP 503')`, [claimed[0].delivery_id])
    const [d] = await db.sql<{ status: string; last_error: string }>(`select status, last_error from public.notification_deliveries where id = $1`, [claimed[0].delivery_id])
    expect(d).toEqual({ status: 'pending', last_error: 'SMTP 503' })
    // The task operation that produced it was not affected.
    const [live] = await db.sql<{ status: string }>(`select status from public.tasks where id = $1`, [t.id])
    expect(live.status).toBe('assigned')
  })
})

describe('push + email delivery (FR-008 §13)', () => {
  const sub = (n: string) => [`https://push.example.com/${n}-${randomUUID()}`, 'p256dh-key', 'auth-key']
  const channelsFor = (taskId: string, recipient: string) =>
    db.sql<{ channel: string }>(
      `select d.channel from public.notification_deliveries d join public.notifications n on n.id = d.notification_id
        where n.task_id = $1 and n.recipient_id = $2`, [taskId, recipient]).then((r) => r.map((x) => x.channel))

  it('email is on by default and is the channel for people without a registered device', async () => {
    const [p] = await db.sql<{ notify_email: boolean }>(`select notify_email from public.profiles where user_id = $1`, [s.member.id])
    expect(p.notify_email).toBe(true)
    const t = await newTask(s.member.id)
    expect(await channelsFor(t.id, s.member.id)).toEqual(['email'])
  })

  it('a registered device gets push instead of email; opting out of email sends nothing external', async () => {
    const [endpoint, p256dh, auth] = sub('member')
    await db.as(s.member, `select public.save_push_subscription($1, $2, $3)`, [endpoint, p256dh, auth])
    const t = await newTask(s.member.id)
    expect(await channelsFor(t.id, s.member.id)).toEqual(['push'])

    await db.as(s.member, `select public.delete_push_subscription($1)`, [endpoint])
    await db.sql(`update public.profiles set notify_email = false where user_id = $1`, [s.member.id])
    const t2 = await newTask(s.member.id)
    expect(await channelsFor(t2.id, s.member.id)).toEqual([])
    await db.sql(`update public.profiles set notify_email = true where user_id = $1`, [s.member.id])
  })

  it('subscriptions are private: no direct reads/writes, only the owner can remove theirs', async () => {
    const [endpoint, p256dh, auth] = sub('reviewer')
    await db.as(s.reviewer, `select public.save_push_subscription($1, $2, $3)`, [endpoint, p256dh, auth])
    await expectCode(db.as(s.reviewer, `select * from public.push_subscriptions`), '42501')
    await expectCode(db.as(s.reviewer, `insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://x', 'a', 'b')`, [s.reviewer.id]), '42501')
    await expectCode(db.as(s.reviewer, `select * from public.push_targets($1)`, [s.reviewer.id]), '42501')
    await expectCode(db.as('anon', `select public.save_push_subscription($1, $2, $3)`, sub('anon')), '42501')
    await expectCode(db.as(s.member, `select public.save_push_subscription('http://insecure', 'a', 'b')`), '23514')
    // Someone else cannot delete it…
    await db.as(s.member, `select public.delete_push_subscription($1)`, [endpoint])
    expect(await db.as('service_role', `select * from public.push_targets($1)`, [s.reviewer.id])).toHaveLength(1)
    // …but if they sign in on the same browser, the device moves to them.
    await db.as(s.member, `select public.save_push_subscription($1, $2, $3)`, [endpoint, p256dh, auth])
    expect(await db.as('service_role', `select * from public.push_targets($1)`, [s.reviewer.id])).toHaveLength(0)
    expect(await db.as('service_role', `select * from public.push_targets($1)`, [s.member.id])).toHaveLength(1)
    await db.as('service_role', `select public.remove_push_endpoint($1)`, [endpoint])
    expect(await db.as('service_role', `select * from public.push_targets($1)`, [s.member.id])).toHaveLength(0)
  })

  it('workers only claim the channels they can send', async () => {
    await db.sql(`update public.notification_deliveries set status = 'delivered'`)
    const [endpoint, p256dh, auth] = sub('member2')
    await db.as(s.member2, `select public.save_push_subscription($1, $2, $3)`, [endpoint, p256dh, auth])
    const t1 = await newTask(s.member2.id)
    const t2 = await newTask(s.member.id)
    const pushOnly = await db.as<{ channel: string; task_id: string; recipient_id: string }>('service_role', `select * from public.claim_notification_deliveries(50, array['push'])`)
    expect(pushOnly.map((d) => [d.channel, d.task_id, d.recipient_id])).toEqual([['push', t1.id, s.member2.id]])
    const email = await db.as<{ channel: string; task_id: string }>('service_role', `select * from public.claim_notification_deliveries(50, array['email'])`)
    expect(email.map((d) => [d.channel, d.task_id])).toEqual([['email', t2.id]])
    await db.as(s.member2, `select public.delete_push_subscription($1)`, [endpoint])
  })
})

describe('ask a teammate for help', () => {
  type Help = { id: string; status: string; task_title: string | null; helper_id: string }
  const ask = (who: Parameters<Db['as']>[0], helper: string, msg: string, task: string | null = null, about: string | null = task ? null : 'General') =>
    db.as<Help>(who, `select * from public.ask_for_help($1, $2, $3, $4, $5)`, [s.orgId, helper, msg, task, about]).then((r) => r[0])

  it('asker, helper and admin can read; other teammates cannot', async () => {
    const t = await newTask(s.member.id)
    const h = await ask(s.member, s.member2.id, 'How do I export the deck?', t.id)
    expect(h.task_title).toBe('Ship landing page')
    for (const who of [s.member, s.member2, s.admin]) {
      expect(await db.as(who, `select id from public.help_requests where id = $1`, [h.id])).toHaveLength(1)
    }
    expect(await db.as(s.reviewer, `select id from public.help_requests where id = $1`, [h.id])).toHaveLength(0)
    // The helper is told, but still cannot open the asker's task itself.
    const [n] = await db.as<{ type: string; task_id: string | null; payload: { help_id: string } }>(s.member2,
      `select type, task_id, payload from public.notifications where payload->>'help_id' = $1`, [h.id])
    expect(n).toMatchObject({ type: 'help_requested', task_id: null, payload: { help_id: h.id } })
    expect(await db.as(s.member2, `select id from public.tasks where id = $1`, [t.id])).toHaveLength(0)
  })

  it('can be about a free-text topic instead of a task', async () => {
    const [h] = await db.as<Help>(s.member, `select * from public.ask_for_help($1, $2, $3, null, $4)`,
      [s.orgId, s.member2.id, 'Which font do we use?', '  Brand guidelines  '])
    expect(h.task_title).toBe('Brand guidelines')
    // "About" is optional.
    expect((await ask(s.member, s.member2.id, 'hi', null, '   ')).task_title).toBeNull()
    expect((await ask(s.member, s.member2.id, 'hi', null, null)).task_title).toBeNull()
  })

  it('validates who and what', async () => {
    await expectCode(ask(s.member, s.member.id, 'me?'), 'OT422')
    await expectCode(ask(s.member, s.member2.id, '   '), 'OT422')
    const other = await db.seedOrg('Initech', 'UTC')
    await expectCode(ask(s.member, other.member.id, 'hi'), 'OT422') // not in this org
    const notMine = await newTask(s.member2.id)
    await expectCode(ask(s.member, s.admin.id, 'look at this', notMine.id), 'OT404') // can't attach others' tasks
    await expectCode(db.as(s.member, `insert into public.help_requests (organization_id, requester_id, helper_id, message) values ($1, $2, $3, 'x')`,
      [s.orgId, s.member.id, s.member2.id]), '42501')
  })

  it('replies notify the other side; only participants (or admin) can reply or solve', async () => {
    const h = await ask(s.member, s.member2.id, 'Stuck on the API key')
    await db.as(s.member2, `select public.reply_to_help($1, $2)`, [h.id, 'Use the secret key'])
    const toAsker = await db.as<{ type: string }>(s.member, `select type from public.notifications where payload->>'help_id' = $1`, [h.id])
    expect(toAsker.map((n) => n.type)).toEqual(['help_replied'])
    await expectCode(db.as(s.reviewer, `select public.reply_to_help($1, 'hi')`, [h.id]), 'OT404')
    await expectCode(db.as(s.reviewer, `select public.set_help_status($1, true)`, [h.id]), 'OT404')
    const [solved] = await db.as<Help>(s.member, `select * from public.set_help_status($1, true)`, [h.id])
    expect(solved.status).toBe('solved')
    const [reopened] = await db.as<Help>(s.admin, `select * from public.set_help_status($1, false)`, [h.id])
    expect(reopened.status).toBe('open')
    const replies = await db.as<{ body: string }>(s.member, `select body from public.help_replies where request_id = $1`, [h.id])
    expect(replies.map((r) => r.body)).toEqual(['Use the secret key'])
    expect(await db.as(s.reviewer, `select id from public.help_replies where request_id = $1`, [h.id])).toHaveLength(0)
  })
})

describe('docs library', () => {
  type Doc = { id: string; kind: string; title: string }
  const link = (who: Parameters<Db['as']>[0], url = 'https://docs.google.com/doc/1') =>
    db.as<Doc>(who, `select * from public.add_doc_link($1, $2, $3, $4)`, [s.orgId, 'Brand guide', url, 'Logos and fonts']).then((r) => r[0])
  const file = (who: Parameters<Db['as']>[0], path: string, type = 'application/pdf', bytes = 1000) =>
    db.as<Doc>(who, `select * from public.register_doc_file($1, $2, $3, $4, $5, $6)`, [s.orgId, 'Handbook', path, 'handbook.pdf', type, bytes]).then((r) => r[0])

  it('admins add links and files; every member can see them, outsiders cannot', async () => {
    const l = await link(s.admin)
    const f = await file(s.admin, `${s.orgId}/${randomUUID()}/handbook.pdf`)
    for (const who of [s.member, s.member2, s.reviewer]) {
      expect((await db.as<{ id: string }>(who, `select id from public.team_docs where id = any($1::uuid[])`, [[l.id, f.id]])).length).toBe(2)
    }
    const other = await db.seedOrg('Pied Piper', 'UTC')
    expect(await db.as(other.admin, `select id from public.team_docs where id = $1`, [l.id])).toHaveLength(0)
  })

  it('only admins add or delete; input is validated', async () => {
    await expectCode(link(s.member), 'OT403')
    await expectCode(file(s.member, `${s.orgId}/${randomUUID()}/x.pdf`), 'OT403')
    await expectCode(link(s.admin, 'http://insecure.example'), 'OT422')
    await expectCode(file(s.admin, `${randomUUID()}/${randomUUID()}/x.pdf`), 'OT422') // another org's folder
    await expectCode(file(s.admin, `${s.orgId}/${randomUUID()}/x.exe`, 'application/x-msdownload'), 'OT422')
    await expectCode(file(s.admin, `${s.orgId}/${randomUUID()}/x.pdf`, 'application/pdf', 30 * 1024 * 1024), 'OT422')
    await expectCode(db.as(s.admin, `insert into public.team_docs (organization_id, created_by, title, kind, url) values ($1, $2, 'x', 'link', 'https://x.y')`,
      [s.orgId, s.admin.id]), '42501')
    const l = await link(s.admin)
    await expectCode(db.as(s.member, `select public.delete_doc($1)`, [l.id]), 'OT403')
    await db.as(s.admin, `select public.delete_doc($1)`, [l.id])
    expect(await db.as(s.member, `select id from public.team_docs where id = $1`, [l.id])).toHaveLength(0)
  })
})

describe('task reminders', () => {
  const remind = (who: Parameters<Db['as']>[0], id: string, note: string | null = null) =>
    db.as(who, `select public.remind_task_owner($1, $2)`, [id, note])

  it('admin reminds the owner, with an optional note, at most once per few minutes', async () => {
    const t = await newTask(s.member.id)
    await remind(s.admin, t.id, '  Please finish by 5  ')
    const [n] = await db.as<{ type: string; payload: { title: string; feedback: string } }>(s.member,
      `select type, payload from public.notifications where task_id = $1 and type = 'task_reminder'`, [t.id])
    expect(n.payload).toMatchObject({ title: 'Ship landing page', feedback: 'Please finish by 5' })
    await expectCode(remind(s.admin, t.id), 'OT409')
  })

  it('only admins, only for owned work in progress', async () => {
    const t = await newTask(s.member.id)
    await expectCode(remind(s.member, t.id), 'OT403')
    await expectCode(remind(s.reviewer, t.id), 'OT403')
    await expectCode(remind(s.admin, (await newTask()).id), 'OT422')
    await call(s.admin, 'cancel_task', '$1, $2', [t.id, 'no longer needed'])
    await expectCode(remind(s.admin, t.id), 'OT409')
  })
})

describe('team meetings', () => {
  type Meeting = { id: string; title: string; cancelled_at: string | null }
  const inAnHour = () => new Date(Date.now() + 3600_000).toISOString()
  const schedule = (who: Parameters<Db['as']>[0], invitees: string[], link = 'https://meet.google.com/abc-defg-hij', at = inAnHour()) =>
    db.as<Meeting>(who, `select * from public.schedule_meeting($1, $2, $3, $4, $5::uuid[], $6)`, [s.orgId, 'Weekly sync', link, at, invitees, 'Agenda']).then((r) => r[0])

  it('admin schedules; only invitees are notified and can see it', async () => {
    const m = await schedule(s.admin, [s.member.id, s.admin.id])
    const [n] = await db.as<{ type: string; payload: { meeting_id: string; title: string } }>(s.member,
      `select type, payload from public.notifications where payload->>'meeting_id' = $1`, [m.id])
    expect(n).toMatchObject({ type: 'meeting_scheduled', payload: { meeting_id: m.id } })
    expect(n.payload.title).toMatch(/^Weekly sync · /)
    expect(await db.as(s.admin, `select 1 from public.notifications where payload->>'meeting_id' = $1`, [m.id])).toHaveLength(0) // not self
    expect(await db.as(s.member, `select id from public.team_meetings where id = $1`, [m.id])).toHaveLength(1)
    expect(await db.as(s.member2, `select id from public.team_meetings where id = $1`, [m.id])).toHaveLength(0)
    expect(await db.as(s.member2, `select 1 from public.team_meeting_invitees where meeting_id = $1`, [m.id])).toHaveLength(0)
  })

  it('only admins schedule or cancel; input is validated', async () => {
    await expectCode(schedule(s.member, [s.member2.id]), 'OT403')
    await expectCode(schedule(s.reviewer, [s.member2.id]), 'OT403')
    await expectCode(schedule(s.admin, []), 'OT422')
    await expectCode(schedule(s.admin, [s.member.id], 'http://zoom.us/j/1'), 'OT422')
    await expectCode(schedule(s.admin, [s.member.id], undefined, new Date(Date.now() - 86400_000).toISOString()), 'OT422')
    const other = await db.seedOrg('Hooli', 'UTC')
    await expectCode(schedule(s.admin, [other.member.id]), 'OT422')
    await expectCode(db.as(s.admin, `insert into public.team_meetings (organization_id, created_by, title, link, starts_at) values ($1, $2, 'x', 'https://x.y', now())`,
      [s.orgId, s.admin.id]), '42501')
    const m = await schedule(s.admin, [s.member.id])
    await expectCode(db.as(s.member, `select public.cancel_meeting($1)`, [m.id]), 'OT403')
  })

  it('cancelling tells the invitees', async () => {
    const m = await schedule(s.admin, [s.member2.id])
    const [c] = await db.as<Meeting>(s.admin, `select * from public.cancel_meeting($1)`, [m.id])
    expect(c.cancelled_at).not.toBeNull()
    const types = await db.as<{ type: string }>(s.member2, `select type from public.notifications where payload->>'meeting_id' = $1 order by created_at`, [m.id])
    expect(types.map((t) => t.type)).toEqual(['meeting_scheduled', 'meeting_cancelled'])
  })

  it('reminds invitees and the organizer once, 15 minutes before', async () => {
    const soon = new Date(Date.now() + 10 * 60_000).toISOString()
    const m = await schedule(s.admin, [s.member.id], undefined, soon)
    const reminders = (who: Parameters<Db['as']>[0]) =>
      db.as(who, `select 1 from public.notifications where type = 'meeting_reminder' and payload->>'meeting_id' = $1`, [m.id])
    // Scheduled only 10 minutes ahead: the invite is the reminder.
    await db.sql(`select public.enqueue_meeting_reminders()`)
    expect(await reminders(s.member)).toHaveLength(0)
    await db.sql(`update public.team_meetings set created_at = now() - interval '1 day' where id = $1`, [m.id])
    const [first] = await db.sql<{ n: number }>(`select public.enqueue_meeting_reminders() as n`)
    expect(first.n).toBeGreaterThanOrEqual(2)
    const [again] = await db.sql<{ n: number }>(`select public.enqueue_meeting_reminders() as n`)
    expect(again.n).toBe(0)
    expect(await reminders(s.member)).toHaveLength(1)
    expect(await reminders(s.admin)).toHaveLength(1)
    expect(await reminders(s.member2)).toHaveLength(0)
    await expectCode(db.as(s.admin, `select public.enqueue_meeting_reminders()`), '42501')
  })
})

describe('deleting notifications', () => {
  it('hides only your own; deleted reminders are not re-created', async () => {
    const soon = new Date(Date.now() + 20 * 60_000).toISOString()
    const t = await newTask(s.member2.id, { due: soon })
    await db.as('service_role', `select public.enqueue_deadline_reminders(120)`)
    const [n] = await db.as<{ id: string }>(s.member2, `select id from public.notifications where task_id = $1 and type = 'deadline_approaching'`, [t.id])
    await expectCode(db.as(s.member, `select public.delete_notification($1)`, [n.id]), 'OT404')
    await db.as(s.member2, `select public.delete_notification($1)`, [n.id])
    expect(await db.as(s.member2, `select id from public.notifications where id = $1`, [n.id])).toHaveLength(0)
    await db.as('service_role', `select public.enqueue_deadline_reminders(120)`)
    expect(await db.as(s.member2, `select id from public.notifications where task_id = $1 and type = 'deadline_approaching'`, [t.id])).toHaveLength(0)
  })

  it('"delete all read" leaves unread ones', async () => {
    const a = await newTask(s.member2.id)
    const b = await newTask(s.member2.id)
    const [na] = await db.as<{ id: string }>(s.member2, `select id from public.notifications where task_id = $1`, [a.id])
    await db.as(s.member2, `select public.mark_notification_read($1)`, [na.id])
    await db.as(s.member2, `select public.delete_read_notifications()`)
    const left = await db.as<{ task_id: string }>(s.member2, `select task_id from public.notifications where task_id in ($1, $2)`, [a.id, b.id])
    expect(left.map((x) => x.task_id)).toEqual([b.id])
  })
})

describe('editing and deleting help messages', () => {
  type Reply = { id: string; body: string; edited_at: string | null; deleted_at: string | null }
  let helpId: string
  beforeAll(async () => {
    const [h] = await db.as<{ id: string }>(s.member, `select * from public.ask_for_help($1, $2, 'Need a hand', null, 'Slides')`, [s.orgId, s.member2.id])
    helpId = h.id
  })

  it('authors edit their own replies (marked edited); others cannot', async () => {
    const [r] = await db.as<Reply>(s.member2, `select * from public.reply_to_help($1, 'Sure, 5 min')`, [helpId])
    await expectCode(db.as(s.member, `select public.edit_help_reply($1, 'hacked')`, [r.id]), 'OT403')
    await expectCode(db.as(s.admin, `select public.edit_help_reply($1, 'hacked')`, [r.id]), 'OT403')
    await expectCode(db.as(s.reviewer, `select public.edit_help_reply($1, 'hacked')`, [r.id]), 'OT404')
    await expectCode(db.as(s.member2, `select public.edit_help_reply($1, '  ')`, [r.id]), 'OT422')
    const [e] = await db.as<Reply>(s.member2, `select * from public.edit_help_reply($1, 'Sure, 10 min')`, [r.id])
    expect(e.body).toBe('Sure, 10 min')
    expect(e.edited_at).not.toBeNull()
  })

  it('deleting a reply wipes its text but keeps its place; it cannot be edited back', async () => {
    const [r] = await db.as<Reply>(s.member, `select * from public.reply_to_help($1, 'my phone number is 555')`, [helpId])
    await expectCode(db.as(s.member2, `select public.delete_help_reply($1)`, [r.id]), 'OT403')
    await db.as(s.member, `select public.delete_help_reply($1)`, [r.id])
    const [d] = await db.as<Reply>(s.member2, `select * from public.help_replies where id = $1`, [r.id])
    expect(d.body).toBe('')
    expect(d.deleted_at).not.toBeNull()
    await expectCode(db.as(s.member, `select public.edit_help_reply($1, 'back')`, [r.id]), 'OT409')
  })

  it('only the asker edits or deletes the request; deleting removes the thread', async () => {
    await expectCode(db.as(s.member2, `select public.edit_help_request($1, 'changed')`, [helpId]), 'OT403')
    const [h] = await db.as<{ message: string; edited_at: string | null }>(s.member, `select * from public.edit_help_request($1, 'Need a hand with slides')`, [helpId])
    expect(h).toMatchObject({ message: 'Need a hand with slides' })
    expect(h.edited_at).not.toBeNull()
    await expectCode(db.as(s.member2, `select public.delete_help_request($1)`, [helpId]), 'OT403')
    await expectCode(db.as(s.admin, `select public.delete_help_request($1)`, [helpId]), 'OT403')
    await db.as(s.member, `select public.delete_help_request($1)`, [helpId])
    expect(await db.sql(`select id from public.help_requests where id = $1`, [helpId])).toHaveLength(0)
    expect(await db.sql(`select id from public.help_replies where request_id = $1`, [helpId])).toHaveLength(0)
  })
})

describe('help receipts, reopen alerts, deleting solved conversations', () => {
  type H = { id: string; requester_read_at: string | null; helper_read_at: string | null }
  const fresh = async () => (await db.as<H>(s.member, `select * from public.ask_for_help($1, $2, 'Quick question', null, null)`, [s.orgId, s.member2.id]))[0]
  const read = (id: string) => db.sql<H>(`select requester_read_at, helper_read_at from public.help_requests where id = $1`, [id]).then((r) => r[0])

  it('asking counts as read for the asker; opening and replying mark the reader; admins do not count', async () => {
    const h = await fresh()
    expect((await read(h.id)).requester_read_at).not.toBeNull()
    expect((await read(h.id)).helper_read_at).toBeNull()
    await db.as(s.admin, `select public.mark_help_read($1)`, [h.id])
    expect((await read(h.id)).helper_read_at).toBeNull()
    await db.as(s.member2, `select public.mark_help_read($1)`, [h.id])
    const seen = (await read(h.id)).helper_read_at
    expect(seen).not.toBeNull()
    await db.as(s.member2, `select public.reply_to_help($1, 'yes?')`, [h.id])
    expect((await read(h.id)).helper_read_at! >= seen!).toBe(true)
  })

  it('reopening alerts the other person', async () => {
    const h = await fresh()
    await db.as(s.member2, `select public.set_help_status($1, true)`, [h.id])
    await db.as(s.member2, `select public.set_help_status($1, false)`, [h.id])
    const types = await db.as<{ type: string }>(s.member, `select type from public.notifications where payload->>'help_id' = $1 order by created_at`, [h.id])
    expect(types.map((t) => t.type)).toEqual(['help_solved', 'help_reopened'])
  })

  it('once solved, either person or an admin can delete; outsiders never', async () => {
    const h = await fresh()
    await expectCode(db.as(s.member2, `select public.delete_help_request($1)`, [h.id]), 'OT403') // still open
    await db.as(s.member, `select public.set_help_status($1, true)`, [h.id])
    await expectCode(db.as(s.reviewer, `select public.delete_help_request($1)`, [h.id]), 'OT404')
    await db.as(s.member2, `select public.delete_help_request($1)`, [h.id])
    expect(await db.sql(`select id from public.help_requests where id = $1`, [h.id])).toHaveLength(0)
    const h2 = await fresh()
    await db.as(s.member2, `select public.set_help_status($1, true)`, [h2.id])
    await db.as(s.admin, `select public.delete_help_request($1)`, [h2.id])
    expect(await db.sql(`select id from public.help_requests where id = $1`, [h2.id])).toHaveLength(0)
  })
})

describe('push devices and notification undo', () => {
  it('lists only your own devices, with their names', async () => {
    const ep = `https://push.example.com/dev-${randomUUID()}`
    await db.as(s.member, `select public.save_push_subscription($1, 'k', 'a', 'Chrome on Windows')`, [ep])
    const mine = await db.as<{ endpoint: string; device: string }>(s.member, `select * from public.my_push_devices()`)
    expect(mine.find((d) => d.endpoint === ep)?.device).toBe('Chrome on Windows')
    const theirs = await db.as<{ endpoint: string }>(s.member2, `select * from public.my_push_devices()`)
    expect(theirs.some((d) => d.endpoint === ep)).toBe(false)
    // Re-registering without a name keeps the old one.
    await db.as(s.member, `select public.save_push_subscription($1, 'k', 'a')`, [ep])
    expect((await db.as<{ endpoint: string; device: string }>(s.member, `select * from public.my_push_devices()`)).find((d) => d.endpoint === ep)?.device).toBe('Chrome on Windows')
    await db.as(s.member, `select public.delete_push_subscription($1)`, [ep])
  })

  it('a deleted notification can be restored by its recipient only', async () => {
    const t = await newTask(s.member2.id)
    const [n] = await db.as<{ id: string }>(s.member2, `select id from public.notifications where task_id = $1`, [t.id])
    await db.as(s.member2, `select public.delete_notification($1)`, [n.id])
    await expectCode(db.as(s.member, `select public.restore_notification($1)`, [n.id]), 'OT404')
    await db.as(s.member2, `select public.restore_notification($1)`, [n.id])
    expect(await db.as(s.member2, `select id from public.notifications where id = $1`, [n.id])).toHaveLength(1)
  })
})

describe('sign-in link guard', () => {
  const h = (c: string) => c.repeat(64).slice(0, 64)
  // Refused sign-ins belong to no company: only platform admins see them.
  let other: Awaited<ReturnType<Db['seedOrg']>>
  beforeAll(async () => {
    await db.sql(`insert into app.platform_admins (user_id) values ($1) on conflict do nothing`, [s.admin.id])
    other = await db.seedOrg('Other company', 'UTC')
  })
  it('counts attempts per network/address and distinct refused emails', async () => {
    const ip = h('a')
    for (const e of ['1', '2', '2']) await db.as('service_role', `select public.record_auth_link_attempt($1, $2, 'denied', 'x@y.com')`, [ip, h(e)])
    await db.as('service_role', `select public.record_auth_link_attempt($1, $2, 'sent')`, [ip, h('3')])
    const [u] = await db.as<{ ip_attempts: number; email_attempts: number; ip_denied_emails: number }>('service_role', `select * from public.auth_link_usage($1, $2)`, [ip, h('2')])
    expect(u).toEqual({ ip_attempts: 4, email_attempts: 2, ip_denied_emails: 2 })
  })

  it('alerts admins once per hour when many unknown emails are tried', async () => {
    for (const e of ['b', 'c', 'd', 'e', 'f', 'g']) await db.as('service_role', `select public.record_auth_link_attempt($1, $2, 'denied', 'Mallory@X.com')`, [h('z'), h(e)])
    const alerts = await db.as<{ type: string }>(s.admin, `select type from public.notifications where type = 'security_alert'`)
    expect(alerts).toHaveLength(1)
    expect(await db.as(s.member, `select id from public.notifications where type = 'security_alert'`)).toHaveLength(0)
  })

  it('tells admins which email tried to sign in and why, once per email per hour', async () => {
    for (let i = 0; i < 2; i++) await db.as('service_role', `select public.record_auth_link_attempt($1, $2, 'denied', 'Outsider@Gmail.com', 'deactivated')`, [h('q'), h('r')])
    const rows = await db.as<{ payload: { email: string; reason: string } }>(s.admin, `select payload from public.notifications where type = 'sign_in_refused' and payload->>'email' = 'outsider@gmail.com'`)
    expect(rows).toHaveLength(1)
    expect(rows[0].payload.reason).toBe('deactivated')
    expect(await db.as(s.member, `select id from public.notifications where type = 'sign_in_refused'`)).toHaveLength(0)
    expect(await db.as(other.admin, `select id from public.notifications where type in ('sign_in_refused', 'security_alert')`)).toHaveLength(0)
  })

  it('only admins can see refused attempts (full email); nobody can touch the table directly', async () => {
    const rows = await db.as<{ email: string }>(s.admin, `select * from public.recent_refused_sign_ins()`)
    expect(rows.map((r) => r.email)).toEqual(expect.arrayContaining(['mallory@x.com', 'x@y.com']))
    // Allowed attempts never store the email.
    await db.as('service_role', `select public.record_auth_link_attempt($1, $2, 'sent', 'member@acme.test')`, ['s'.repeat(64), 't'.repeat(64)])
    expect(await db.sql(`select 1 from public.auth_link_attempts where email = 'member@acme.test'`)).toHaveLength(0)
    await expectCode(db.as(s.member, `select * from public.recent_refused_sign_ins()`), 'OT403')
    await expectCode(db.as(other.admin, `select * from public.recent_refused_sign_ins()`), 'OT403')
    await expectCode(db.as(s.admin, `select * from public.auth_link_attempts`), '42501')
    await expectCode(db.as('anon', `select public.record_auth_link_attempt('a', 'b', 'sent')`), '42501')
  })
})

describe('shown receipts and email fallback', () => {
  const pushTask = async () => {
    const t = await newTask(s.member2.id)
    const [n] = await db.sql<{ id: string }>(`select id from public.notifications where task_id = $1 and recipient_id = $2`, [t.id, s.member2.id])
    // Simulate: delivered by push, created 5 minutes ago.
    await db.sql(`delete from public.notification_deliveries where notification_id = $1`, [n.id])
    await db.sql(`insert into public.notification_deliveries (notification_id, channel, status) values ($1, 'push', 'delivered')`, [n.id])
    await db.sql(`update public.notifications set created_at = now() - interval '5 minutes' where id = $1`, [n.id])
    return n.id
  }
  const emailQueued = (id: string) => db.sql(`select 1 from public.notification_deliveries where notification_id = $1 and channel = 'email'`, [id]).then((r) => r.length > 0)

  it('only the recipient can mark an alert shown', async () => {
    const id = await pushTask()
    expect((await db.as<{ mark_notifications_shown: number }>(s.member, `select public.mark_notifications_shown($1)`, [[id]]))[0].mark_notifications_shown).toBe(0)
    expect((await db.as<{ mark_notifications_shown: number }>(s.member2, `select public.mark_notifications_shown($1)`, [[id]]))[0].mark_notifications_shown).toBe(1)
  })

  it('emails alerts no device showed after 2 minutes — once, and not if shown/read/deleted/opted out', async () => {
    const unseen = await pushTask()
    const shown = await pushTask()
    const read = await pushTask()
    const deleted = await pushTask()
    await db.as(s.member2, `select public.mark_notifications_shown($1)`, [[shown]])
    await db.as(s.member2, `select public.mark_notification_read($1)`, [read])
    await db.as(s.member2, `select public.delete_notification($1)`, [deleted])
    await db.as('service_role', `select public.enqueue_unseen_fallbacks()`)
    expect(await emailQueued(unseen)).toBe(true)
    expect(await emailQueued(shown)).toBe(false)
    expect(await emailQueued(read)).toBe(false)
    expect(await emailQueued(deleted)).toBe(false)
    await db.as('service_role', `select public.enqueue_unseen_fallbacks()`)
    expect((await db.sql(`select 1 from public.notification_deliveries where notification_id = $1 and channel = 'email'`, [unseen])).length).toBe(1)

    await db.sql(`update public.profiles set notify_email = false where user_id = $1`, [s.member2.id])
    const optedOut = await pushTask()
    await db.as('service_role', `select public.enqueue_unseen_fallbacks()`)
    expect(await emailQueued(optedOut)).toBe(false)
    await db.sql(`update public.profiles set notify_email = true where user_id = $1`, [s.member2.id])
  })

  it('waits the full 2 minutes, and expires deliveries stuck for over 2 hours', async () => {
    const t = await newTask(s.member2.id)
    const [n] = await db.sql<{ id: string }>(`select id from public.notifications where task_id = $1 and recipient_id = $2`, [t.id, s.member2.id])
    await db.sql(`delete from public.notification_deliveries where notification_id = $1`, [n.id])
    await db.sql(`insert into public.notification_deliveries (notification_id, channel, status) values ($1, 'push', 'delivered')`, [n.id])
    await db.as('service_role', `select public.enqueue_unseen_fallbacks()`)
    expect(await emailQueued(n.id)).toBe(false) // brand new: give devices time to show it

    await db.sql(`update public.notification_deliveries set status = 'pending', created_at = now() - interval '3 hours' where notification_id = $1`, [n.id])
    await db.as('service_role', `select public.enqueue_unseen_fallbacks()`)
    const [d] = await db.sql<{ status: string; last_error: string }>(`select status, last_error from public.notification_deliveries where notification_id = $1 and channel = 'push'`, [n.id])
    expect(d).toEqual({ status: 'failed', last_error: 'expired' })
  })

  it('expires a queued email whose alert is over 2 hours old, even if queued recently', async () => {
    const id = await pushTask()
    await db.sql(`update public.notifications set created_at = now() - interval '3 hours' where id = $1`, [id])
    await db.sql(`insert into public.notification_deliveries (notification_id, channel) values ($1, 'email')`, [id])
    await db.as('service_role', `select public.enqueue_unseen_fallbacks()`)
    const [d] = await db.sql<{ status: string }>(`select status from public.notification_deliveries where notification_id = $1 and channel = 'email'`, [id])
    expect(d.status).toBe('failed')
  })

  it('never hands a stale alert email to the sender', async () => {
    const id = await pushTask()
    await db.sql(`update public.notifications set created_at = now() - interval '3 hours' where id = $1`, [id])
    await db.sql(`insert into public.notification_deliveries (notification_id, channel) values ($1, 'email')`, [id])
    const claimed = await db.as<{ notification_id: string }>('service_role', `select * from public.claim_notification_deliveries(100, array['email'])`)
    expect(claimed.some((c) => c.notification_id === id)).toBe(false)
  })

  it('users cannot run the fallback job', async () => {
    await expectCode(db.as(s.admin, `select public.enqueue_unseen_fallbacks()`), '42501')
  })
})

describe('deleting (archiving) finished tasks', () => {
  type T = { id: string; status: string; archived_at: string | null }
  const finished = async () => {
    const t = await newTask(s.member.id)
    await call(s.member, 'submit_task', '$1', [t.id])
    await call(s.admin, 'approve_task', '$1', [t.id])
    return t.id
  }

  it('only admins, only cancelled tasks; recorded in history; restorable', async () => {
    const open = await newTask(s.member.id)
    await expectCode(db.as(s.admin, `select public.archive_task($1)`, [open.id]), 'OT409')
    await expectCode(db.as(s.admin, `select public.archive_task($1)`, [await finished()]), 'OT409') // approved: leaves at day close
    const c = await newTask(s.member.id)
    await call(s.admin, 'cancel_task', `$1, 'not needed'`, [c.id])
    const id = c.id
    await expectCode(db.as(s.member, `select public.archive_task($1)`, [id]), 'OT403')
    const [a] = await db.as<T>(s.admin, `select * from public.archive_task($1)`, [id])
    expect(a.archived_at).not.toBeNull()
    const [r] = await db.as<T>(s.admin, `select * from public.restore_task($1)`, [id])
    expect(r.archived_at).toBeNull()
    const evs = await db.sql<{ event_type: string }>(`select event_type from public.task_events where task_id = $1 order by created_at`, [id])
    expect(evs.map((e) => e.event_type).slice(-2)).toEqual(['archived', 'restored'])
  })

  it('"clear finished" archives approved + cancelled only, and keeps report rows intact', async () => {
    const done = await finished()
    const cancelled = await newTask(s.member.id)
    await call(s.admin, 'cancel_task', `$1, 'n/a'`, [cancelled.id])
    const running = await newTask(s.member.id)
    await expectCode(db.as(s.member, `select public.archive_finished_tasks($1)`, [s.orgId]), 'OT403')
    await db.as(s.admin, `select public.archive_finished_tasks($1)`, [s.orgId])
    const rows = await db.sql<T>(`select id, status, archived_at from public.tasks where id = any($1)`, [[done, cancelled.id, running.id]])
    const by = Object.fromEntries(rows.map((x) => [x.id, x.archived_at !== null]))
    expect(by).toEqual({ [done]: true, [cancelled.id]: true, [running.id]: false })
  })
})

describe('closing a day archives all its tasks and locks the day', () => {
  it('every task of that day leaves the lists except carried-forward ones; the snapshot keeps them', async () => {
    const o = await db.seedOrg('Umbrella', 'UTC')
    const day = '2026-02-10'
    const mk = async (title: string) => (await db.as<Task>(o.admin,
      `select * from public.create_task(p_organization_id => $1, p_title => $2, p_planned_date => $3, p_assignee_id => $4)`,
      [o.orgId, title, day, o.member.id]))[0]
    const approved = await mk('done')
    const cancelled = await mk('dropped')
    const open = await mk('still going')
    const carried = await mk('next day')
    await call(o.member, 'submit_task', '$1', [approved.id])
    await call(o.admin, 'approve_task', '$1', [approved.id])
    await call(o.admin, 'cancel_task', `$1, 'n/a'`, [cancelled.id])

    await db.as(o.admin, `select public.close_daily_report($1, $2, p_carry_forward => $3)`,
      [o.orgId, day, JSON.stringify([{ task_id: carried.id, date: '2026-02-11' }])])

    const ids = [approved.id, cancelled.id, open.id, carried.id]
    const rows = await db.sql<{ id: string; archived_at: string | null }>(`select id, archived_at from public.tasks where id = any($1)`, [ids])
    const archived = Object.fromEntries(rows.map((r) => [r.id, r.archived_at !== null]))
    expect(archived).toEqual({ [approved.id]: true, [cancelled.id]: true, [open.id]: true, [carried.id]: false })
    const snap = await db.sql<{ task_id: string; end_of_day_status: string }>(
      `select t.task_id, t.end_of_day_status from public.daily_report_tasks t join public.daily_reports r on r.id = t.report_id where r.organization_id = $1`, [o.orgId])
    expect(snap.map((x) => x.task_id).sort()).toEqual([...ids].sort())
    expect(snap.find((x) => x.task_id === approved.id)?.end_of_day_status).toBe('approved')
    const [ev] = await db.sql<{ event_type: string; metadata: { reason: string } }>(
      `select event_type, metadata from public.task_events where task_id = $1 order by created_at desc limit 1`, [open.id])
    expect(ev).toMatchObject({ event_type: 'archived', metadata: { reason: 'day closed' } })
  })

  it('no task can be added to or moved onto a closed day until it is reopened', async () => {
    const o = await db.seedOrg('Initech', 'UTC')
    const day = '2026-02-10'
    const create = (date: string) => db.as<Task>(o.admin,
      `select * from public.create_task(p_organization_id => $1, p_title => 'x', p_planned_date => $2)`, [o.orgId, date])
    const [before] = await create('2026-02-09')
    await db.as(o.admin, `select public.close_daily_report($1, $2)`, [o.orgId, day])

    await expectCode(create(day), 'OT409')
    await expectCode(db.as(o.admin, `select public.carry_forward_task($1, $2)`, [before.id, day]), 'OT409')

    const [rpt] = await db.sql<{ id: string }>(`select id from public.daily_reports where organization_id = $1 and report_date = $2`, [o.orgId, day])
    await db.as(o.admin, `select public.reopen_daily_report($1, 'forgot one')`, [rpt.id])
    const [added] = await create(day)
    expect(added.id).toBeTruthy()
  })
})

describe('review reminders and re-push', () => {
  // A zone where it's midday right now, so quiet hours don't get in the way.
  const middayZone = () => { const off = 12 - new Date().getUTCHours(); return off === 0 ? 'UTC' : `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}` }
  const nightZone = () => { const off = 3 - new Date().getUTCHours(); const o = off < -11 ? off + 24 : off; return o === 0 ? 'UTC' : `Etc/GMT${o > 0 ? '-' : '+'}${Math.abs(o)}` }
  const setZone = (tz: string) => db.sql(`update public.organizations set timezone = $2 where id = $1`, [s.orgId, tz])
  const waiting = (taskId: string) => db.sql<{ recipient_id: string }>(
    `select recipient_id from public.notifications where task_id = $1 and type = 'review_waiting'`, [taskId])
  const submitted = async (hoursAgo: number) => {
    const t = await newTask(s.member.id)
    await call(s.member, 'submit_task', '$1', [t.id])
    await db.sql(`update public.tasks set submitted_at = now() - make_interval(mins => $2::int) where id = $1`, [t.id, Math.round(hoursAgo * 60)])
    return t
  }

  it('reminds admins and reviewers after 1 hour, again after 4, never the submitter', async () => {
    await setZone(middayZone())
    const fresh = await submitted(0)
    const t = await submitted(1.5)
    await db.as('service_role', `select public.enqueue_review_reminders()`)
    expect(await waiting(fresh.id)).toHaveLength(0)
    expect((await waiting(t.id)).map((r) => r.recipient_id).sort()).toEqual([s.admin.id, s.reviewer.id].sort())
    await db.as('service_role', `select public.enqueue_review_reminders()`)
    expect(await waiting(t.id)).toHaveLength(2) // once per stage
    await db.sql(`update public.tasks set submitted_at = now() - interval '5 hours' where id = $1`, [t.id])
    await db.as('service_role', `select public.enqueue_review_reminders()`)
    expect(await waiting(t.id)).toHaveLength(4)
    await setZone('Asia/Kolkata')
  })

  it('stays quiet at night and once the work is reviewed', async () => {
    await setZone(nightZone())
    const t = await submitted(2)
    await db.as('service_role', `select public.enqueue_review_reminders()`)
    expect(await waiting(t.id)).toHaveLength(0)
    await setZone(middayZone())
    await call(s.admin, 'approve_task', '$1', [t.id])
    await db.as('service_role', `select public.enqueue_review_reminders()`)
    expect(await waiting(t.id)).toHaveLength(0)
    await setZone('Asia/Kolkata')
  })

  it('pushes an unseen alert once more after 2 minutes, but not a seen one', async () => {
    const make = async () => {
      const t = await newTask(s.member2.id)
      const [n] = await db.sql<{ id: string }>(`select id from public.notifications where task_id = $1 and recipient_id = $2`, [t.id, s.member2.id])
      await db.sql(`delete from public.notification_deliveries where notification_id = $1`, [n.id])
      await db.sql(`insert into public.notification_deliveries (notification_id, channel, status, attempt_count, delivered_at) values ($1, 'push', 'delivered', 1, now())`, [n.id])
      await db.sql(`update public.notifications set created_at = now() - interval '3 minutes' where id = $1`, [n.id])
      return n.id
    }
    const push = (id: string) => db.sql<{ status: string }>(`select status from public.notification_deliveries where notification_id = $1 and channel = 'push'`, [id]).then((r) => r[0]!.status)
    const unseen = await make()
    const seen = await make()
    await db.as(s.member2, `select public.mark_notifications_shown($1)`, [[seen]])
    await db.as('service_role', `select public.enqueue_unseen_fallbacks()`)
    expect(await push(unseen)).toBe('pending')
    expect(await push(seen)).toBe('delivered')
    // Sent again (attempt 2) and still unseen: no third push.
    await db.sql(`update public.notification_deliveries set status = 'delivered', attempt_count = 2 where notification_id = $1`, [unseen])
    await db.as('service_role', `select public.enqueue_unseen_fallbacks()`)
    expect(await push(unseen)).toBe('delivered')
  })

  it('users cannot run the review reminder job', async () => {
    await expectCode(db.as(s.admin, `select public.enqueue_review_reminders()`), '42501')
  })
})

describe('internal functions are private', () => {
  it('a signed-in user cannot send alerts or write audit entries directly, in any company', async () => {
    const other = await db.seedOrg('Elsewhere', 'UTC')
    await expect(db.as(s.member, `select app.audit($1, 'x', 'y', $1)`, [other.orgId])).rejects.toThrow()
    await expect(db.as(s.member, `select app.notify($1, $2, null, 'security_alert', '{"title":"x"}'::jsonb, 'probe')`, [other.orgId, other.admin.id])).rejects.toThrow()
    const open = await db.sql<{ f: string }>(`select p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'app' and p.provolatile = 'v' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')`)
    expect(open).toEqual([])
  })
})
