-- Remind invitees (and the organizer) 15 minutes before a team meeting.
-- A database job runs every minute; each person gets one reminder per meeting.
-- Meetings scheduled less than 15 minutes ahead skip it (the invite just went).
-- Tags: FR-008 FR-015

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved', 'help_reopened', 'security_alert',
  'sign_in_refused', 'meeting_scheduled', 'meeting_cancelled', 'meeting_reminder'));

-- Run by the scheduler (service role / database owner only).
create or replace function public.enqueue_meeting_reminders(p_before interval default interval '15 minutes') returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  for r in
    select mt.id, mt.organization_id, app.meeting_label(mt) as label, who.user_id
      from public.team_meetings mt
      cross join lateral (
        select i.user_id from public.team_meeting_invitees i where i.meeting_id = mt.id
        union select mt.created_by
      ) who
      join public.memberships m on m.organization_id = mt.organization_id and m.user_id = who.user_id and m.status = 'active'
     where mt.cancelled_at is null
       and mt.starts_at > now() and mt.starts_at <= now() + p_before
       and mt.created_at <= mt.starts_at - p_before
       and not exists (select 1 from public.notifications x where x.dedupe_key = 'meeting_reminder:' || mt.id || ':' || who.user_id)
  loop
    perform app.notify(r.organization_id, r.user_id, null, 'meeting_reminder',
      jsonb_build_object('meeting_id', r.id, 'title', r.label),
      'meeting_reminder:' || r.id || ':' || r.user_id);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.enqueue_meeting_reminders(interval) from public, anon, authenticated;
grant execute on function public.enqueue_meeting_reminders(interval) to service_role;

-- Every minute: queue due reminders, then (only if something is due) ask the
-- app to send it. Skipped where the extensions don't exist (local test database).
do $outer$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_cron with schema pg_catalog;
    create extension if not exists pg_net with schema extensions;
    if exists (select 1 from cron.job where jobname = 'ops-meeting-reminders') then
      perform cron.unschedule('ops-meeting-reminders');
    end if;
    perform cron.schedule('ops-meeting-reminders', '* * * * *', $job$
      select net.http_post(
        url := 'https://atmorsops-seven.vercel.app/api/notifications/deliver',
        headers := '{"Content-Type": "application/json"}'::jsonb,
        body := '{}'::jsonb
      )
      where public.enqueue_meeting_reminders() > 0;
    $job$);
  end if;
exception when others then
  raise warning 'meeting reminder scheduler not installed: %', sqlerrm;
end
$outer$;
