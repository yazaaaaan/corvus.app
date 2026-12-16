// One wording for a notification everywhere it surfaces: in-app toast, Web Push
// and email.  Tags: FR-008
import { NOTIFICATION_LABEL } from '@/lib/tasks/labels'

// `highlight`: team meetings stand out (in-app colour, sticky pop-ups, 📅 in push/email).
export type NotificationView = { title: string; detail: string | null; href: string; highlight: boolean }

export function describeNotification(n: { type: string; task_id: string | null; payload: Record<string, unknown> }): NotificationView {
  const title = NOTIFICATION_LABEL[n.type] ?? 'New notification'
  const task = typeof n.payload.title === 'string' ? n.payload.title : null
  const feedback = typeof n.payload.feedback === 'string' ? n.payload.feedback : null
  const detail = n.type === 'sign_in_refused' ? refusedDetail(n.payload)
    : feedback ? `${task ?? ''}${task ? ' — ' : ''}“${feedback.slice(0, 140)}”` : task
  const d = n.payload.report_date
  const help = n.payload.help_id
  const meeting = n.payload.meeting_id
  const href = n.type === 'security_alert' || n.type === 'sign_in_refused' ? '/settings#security'
    : n.type === 'lead_drafts_waiting' ? '/leads/approvals'
    : n.type === 'lead_reply_hot' ? '/leads/conversations'
    : n.type === 'meeting_booked' ? '/meetings/upcoming'
    : n.type === 'join_requested' ? '/team#requests'
    : n.task_id
    ? `/tasks/${n.task_id}`
    : typeof help === 'string' && /^[0-9a-f-]{36}$/i.test(help) ? `/help#h-${help}`
    : typeof meeting === 'string' && /^[0-9a-f-]{36}$/i.test(meeting) ? `/team#m-${meeting}`
    : typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `/reports/${d}` : '/notifications'
  return { title, detail, href, highlight: n.type.startsWith('meeting_') && n.type !== 'meeting_booked' }
}

const REFUSED_WHY: Record<string, string> = {
  not_invited: 'not invited',
  invite_expired: 'invitation expired or withdrawn',
  deactivated: 'deactivated member',
}

/** "someone@gmail.com tried to sign in (not invited)" */
function refusedDetail(p: Record<string, unknown>) {
  const email = typeof p.email === 'string' ? p.email : 'Someone'
  const why = typeof p.reason === 'string' ? REFUSED_WHY[p.reason] : undefined
  return `${email} tried to sign in${why ? ` (${why})` : ''}`
}
