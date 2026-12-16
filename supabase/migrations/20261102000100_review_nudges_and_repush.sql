-- Make sure submitted work doesn't sit unseen.  Tags: FR-008 FR-015 §13
--  * "Still waiting for your review": if a task stays submitted for 1 hour,
--    admins and reviewers get a reminder; a second one after 4 hours. Only
--    between 08:00 and 22:00 in the team's time zone (a reminder due at night
--    goes out in the morning). Never to the person who submitted it.
--  * Phones in deep sleep sometimes hold a push for hours. If no device has
--    shown an alert 2 minutes after it went out, push it once more (the push
--    service replaces the held copy, so it is never shown twice) alongside the
--    existing email fallback.

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved', 'help_reopened', 'security_alert',
  'sign_in_refused', 'meeting_scheduled', 'meeting_cancelled', 'meeting_reminder',
  'task_reminder', 'review_waiting'));

-- Run by the scheduler (service role / database owner only).
create or replace function public.enqueue_review_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  for r in
    select t.id, t.organization_id, t.title, t.submitted_at, m.user_id,
           'review_waiting:' || t.id || ':' || extract(epoch from t.submitted_at)::bigint || ':'
             || case when t.submitted_at <= now() - interval '4 hours' then 2 else 1 end || ':' || m.user_id as key
      from public.tasks t
      join public.organizations o on o.id = t.organization_id
      join public.memberships m on m.organization_id = t.organization_id and m.status = 'active' and m.role in ('admin', 'reviewer')
      join public.profiles p on p.user_id = m.user_id and p.is_active
     where t.status = 'submitted' and t.archived_at is null
       and t.submitted_at <= now() - interval '1 hour'
       and t.submitted_at > now() - interval '3 days'
       and m.user_id is distinct from t.assignee_id
       and extract(hour from now() at time zone o.timezone) between 8 and 21
  loop
    -- One per stage, per submission (a resubmission starts over).
    if not exists (select 1 from public.notifications x
                    where x.dedupe_key = r.key) then
      perform app.notify(r.organization_id, r.user_id, r.id, 'review_waiting',
        jsonb_build_object('title', r.title, 'submitted_at', r.submitted_at),
        r.key);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

revoke execute on function public.enqueue_review_reminders() from public, anon, authenticated;
grant execute on function public.enqueue_review_reminders() to service_role;

-- Same fallback rules as before, plus one re-push for alerts no device showed.
create or replace function public.enqueue_unseen_fallbacks(p_after interval default interval '2 minutes') returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.notification_deliveries d
     set status = 'failed', locked_until = null, last_error = 'expired'
    from public.notifications nt
   where nt.id = d.notification_id and d.status in ('pending', 'sending')
     and (d.created_at < now() - interval '2 hours' or nt.created_at < now() - interval '2 hours');

  -- Re-push once: only a push that went out on its first attempt.
  update public.notification_deliveries d
     set status = 'pending', next_attempt_at = now(), locked_until = null, delivered_at = null
    from public.notifications nt
   where nt.id = d.notification_id and d.channel = 'push'
     and d.status = 'delivered' and d.attempt_count <= 1
     and nt.created_at < now() - p_after
     and nt.created_at > now() - interval '30 minutes'
     and nt.displayed_at is null and nt.read_at is null and nt.deleted_at is null;

  insert into public.notification_deliveries (notification_id, channel)
  select n.id, 'email'
    from public.notifications n
    join public.profiles p on p.user_id = n.recipient_id
   where n.created_at < now() - p_after
     and n.created_at > now() - interval '2 hours'
     and n.displayed_at is null and n.read_at is null and n.deleted_at is null
     and p.is_active and p.notify_email
     and exists (select 1 from public.notification_deliveries d where d.notification_id = n.id and d.channel = 'push')
     and not exists (select 1 from public.notification_deliveries d where d.notification_id = n.id and d.channel = 'email')
  on conflict (notification_id, channel) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Every 5 minutes: queue due review reminders, then (only if any) ask the app
-- to send them. Skipped where the extensions don't exist (local test database).
do $outer$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_cron with schema pg_catalog;
    create extension if not exists pg_net with schema extensions;
    if exists (select 1 from cron.job where jobname = 'ops-review-reminders') then
      perform cron.unschedule('ops-review-reminders');
    end if;
    perform cron.schedule('ops-review-reminders', '*/5 * * * *', $job$
      select net.http_post(
        url := 'https://atmorsops-seven.vercel.app/api/notifications/deliver',
        headers := '{"Content-Type": "application/json"}'::jsonb,
        body := '{}'::jsonb
      )
      where public.enqueue_review_reminders() > 0;
    $job$);
  end if;
exception when others then
  raise warning 'review reminder scheduler not installed: %', sqlerrm;
end
$outer$;
