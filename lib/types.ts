// Row contracts mirroring supabase/migrations (PRD §11). Tags: FR-003 FR-006 FR-011
export const TASK_STATUSES = ['draft', 'assigned', 'in_progress', 'submitted', 'changes_requested', 'approved', 'cancelled'] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
export type Priority = (typeof PRIORITIES)[number]
export const ROLES = ['admin', 'reviewer', 'member'] as const
export type Role = (typeof ROLES)[number]
/** Roles that can be given to people. */
export const ASSIGNABLE_ROLES = ROLES

export type Organization = { id: string; name: string; timezone: string; created_at: string; ai_enabled: boolean; owner_id: string | null; plan: string; trial_ends_at: string | null; accepts_join_requests: boolean }
export type Profile = { user_id: string; email: string; full_name: string; is_active: boolean; notify_email: boolean }
export type Membership = { id: string; organization_id: string; user_id: string; role: Role; status: 'active' | 'deactivated'; created_at: string }

export type Task = {
  id: string
  organization_id: string
  project_id: string | null
  title: string
  description: string
  expected_output: string
  acceptance_criteria: string
  created_by: string
  assignee_id: string | null
  status: TaskStatus
  priority: Priority
  planned_date: string
  due_at: string | null
  submitted_at: string | null
  approved_at: string | null
  approved_by: string | null
  cancelled_reason: string | null
  archived_at?: string | null
  version: number
  created_at: string
  updated_at: string
}

export type TaskEvent = {
  id: string
  task_id: string
  actor_id: string
  event_type: string
  from_status: TaskStatus | null
  to_status: TaskStatus | null
  metadata: Record<string, unknown>
  created_at: string
}

export type TaskComment = { id: string; task_id: string; author_id: string; kind: 'comment' | 'progress' | 'deliverable_link'; body: string; url: string | null; created_at: string }
export type TaskAttachment = { id: string; task_id: string; uploaded_by: string; filename: string; content_type: string; size_bytes: number; created_at: string }

export type Notification = {
  id: string
  organization_id: string
  task_id: string | null
  report_id: string | null
  type: string
  payload: Record<string, unknown>
  created_at: string
  read_at: string | null
}

export type ReportMetrics = {
  planned: number
  denominator: number
  approved: number
  approved_on_time: number
  with_deadline: number
  submitted_pending: number
  pending_review_past_due: number
  in_progress: number
  changes_requested: number
  not_started: number
  overdue: number
  cancelled: number
  carried_forward: number
}

export type ReportRow = {
  task_id: string
  title: string
  assignee_id: string | null
  assignee_name: string | null
  priority: Priority
  planned_date: string
  due_at: string | null
  status: TaskStatus
  submitted_at: string | null
  approved_at: string | null
  was_overdue: boolean
  approved_on_time: boolean | null
  carry_forward_date?: string | null
}

export type DailyReport = {
  id: string
  organization_id: string
  report_date: string
  timezone: string
  created_by: string
  summary: string
  blockers: string
  notes: string
  status: 'open' | 'closed'
  version: number
  metrics: ReportMetrics
  closed_at: string | null
  closed_by: string | null
}

export type HelpRequest = {
  id: string
  organization_id: string
  requester_id: string
  helper_id: string
  task_id: string | null
  task_title: string | null
  message: string
  status: 'open' | 'solved'
  created_at: string
  solved_at: string | null
  solved_by: string | null
  edited_at: string | null
  requester_read_at: string | null
  helper_read_at: string | null
}
export type HelpReply = { id: string; request_id: string; author_id: string; body: string; created_at: string; edited_at: string | null; deleted_at: string | null }
