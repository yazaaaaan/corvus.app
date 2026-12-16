// Proves the UI's state machine (lib/tasks/transitions.ts) and the database's
// enforced state machine are IDENTICAL for every status × action pair, so the
// UI never offers an action the backend rejects (or hides one it allows).
// Tags: FR-006 AC-12 (PRD §7.2)
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Db } from './harness'
import { canTransition, TRANSITIONS } from '@/lib/tasks/transitions'
import { TASK_STATUSES, type TaskStatus } from '@/lib/types'

let db: Db
let s: Awaited<ReturnType<Db['seedOrg']>>

beforeAll(async () => {
  db = await createDb()
  s = await db.seedOrg('Parity', 'UTC')
}, 60_000)

async function taskIn(status: TaskStatus) {
  const [t] = await db.as<{ id: string }>(s.admin,
    `select id from public.create_task(p_organization_id => $1, p_title => 'p', p_planned_date => current_date, p_assignee_id => $2)`,
    [s.orgId, s.member.id])
  // Force the state directly as superuser (test setup only).
  await db.sql(
    `update public.tasks set status = $2::text::public.task_status,
       approved_at = case when $2::text = 'approved' then now() end,
       approved_by = case when $2::text = 'approved' then $3::uuid end,
       cancelled_reason = case when $2::text = 'cancelled' then 'x' end
     where id = $1`,
    [t.id, status, s.admin.id])
  return t.id
}

const ATTEMPT: Record<keyof typeof TRANSITIONS, (id: string) => Promise<unknown>> = {
  assign: (id) => db.as(s.admin, `select public.assign_task($1, $2)`, [id, s.member2.id]),
  start: (id) => db.as(s.member, `select public.start_task($1)`, [id]),
  resume: (id) => db.as(s.member, `select public.start_task($1)`, [id]),
  submit: (id) => db.as(s.member, `select public.submit_task($1)`, [id]),
  approve: (id) => db.as(s.admin, `select public.approve_task($1)`, [id]),
  request_changes: (id) => db.as(s.admin, `select public.request_changes($1, 'fix')`, [id]),
  reopen: (id) => db.as(s.admin, `select public.reopen_task($1, 'in_progress', 'why')`, [id]),
  cancel: (id) => db.as(s.admin, `select public.cancel_task($1, 'why')`, [id]),
}

describe('UI ↔ DB state machine parity', () => {
  for (const action of Object.keys(TRANSITIONS) as (keyof typeof TRANSITIONS)[]) {
    for (const status of TASK_STATUSES) {
      if (status === 'draft' && action !== 'assign' && action !== 'cancel') continue // drafts have no assignee to act
      // start_task serves both "start" (from assigned) and "resume" (from changes_requested).
      const expected = action === 'start' || action === 'resume'
        ? canTransition(status, 'start') || canTransition(status, 'resume')
        : canTransition(status, action)
      it(`${action} from ${status} → ${expected ? 'allowed' : 'rejected'}`, async () => {
        const id = await taskIn(status)
        const ok = await ATTEMPT[action](id).then(() => true, (e) => {
          if (e.code !== 'OT409') throw e // must be a state rejection, not a permission bug
          return false
        })
        expect(ok).toBe(expected)
      })
    }
  }
})
