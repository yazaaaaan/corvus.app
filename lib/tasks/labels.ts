// Human labels. Status is always shown as TEXT + glyph, never color alone.
// Tags: UX-A11Y (PRD §8 "do not rely on color alone", §16 Accessibility)
import type { Priority, TaskStatus } from '@/lib/types'

export const STATUS_META: Record<TaskStatus, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  assigned: { label: 'Assigned', tone: 'info' },
  in_progress: { label: 'In progress', tone: 'info' },
  submitted: { label: 'Submitted — awaiting review', tone: 'warn' },
  changes_requested: { label: 'Changes requested', tone: 'danger' },
  approved: { label: 'Approved', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
}

export const PRIORITY_LABEL: Record<Priority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
}

export const EVENT_LABEL: Record<string, string> = {
  created: 'Created',
  updated: 'Edited',
  assigned: 'Assigned',
  reassigned: 'Reassigned',
  started: 'Started work',
  resumed: 'Resumed work',
  submitted: 'Submitted for review',
  approved: 'Approved',
  changes_requested: 'Changes requested',
  reopened: 'Reopened',
  cancelled: 'Cancelled',
  carried_forward: 'Carried forward',
  attachment_added: 'Attachment added',
  archived: 'Removed from lists',
  restored: 'Restored',
}

export const NOTIFICATION_LABEL: Record<string, string> = {
  task_assigned: 'You were assigned a task',
  task_unassigned: 'A task was reassigned away from you',
  task_submitted: 'Work submitted for review',
  task_approved: 'Your work was approved',
  changes_requested: 'Changes requested on your work',
  task_reopened: 'Approved work was reopened',
  task_cancelled: 'A task was cancelled',
  deadline_approaching: 'Deadline approaching',
  task_overdue: 'Task is overdue',
  day_closed: 'Daily report closed',
  day_reopened: 'Daily report reopened',
  help_requested: 'A teammate asked for your help',
  help_replied: 'New reply on a help request',
  help_solved: 'Help request marked solved',
  help_reopened: 'Help request reopened',
  security_alert: 'Unusual sign-in activity',
  sign_in_refused: 'Someone outside the team tried to sign in',
  meeting_scheduled: 'You were invited to a team meeting',
  meeting_cancelled: 'A team meeting was cancelled',
  meeting_reminder: 'Team meeting starts in 15 minutes',
  task_reminder: 'Reminder about your task',
  review_waiting: 'Work is still waiting for your review',
  lead_drafts_waiting: 'Yung drafted emails for you to approve',
  lead_reply_hot: 'A prospect replied and needs a look',
  meeting_booked: 'A new meeting was booked on Calendly',
  join_requested: 'Someone asked to join the team',
}
