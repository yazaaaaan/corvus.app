-- Make sure alerts get through without anyone changing device settings.
-- Tags: FR-008 FR-015 §13 Delivery design
--  * A device that actually displays an alert reports it ("shown"); opening or
--    reading the notification also counts.
--  * A job in the database runs every minute: an alert sent by push that no
--    device has shown after 2 minutes gets an email fallback (if the person
--    has email on). Queued deliveries older than 12 hours expire instead of
--    arriving late.

alter table public.notifications add column displayed_at timestamptz;

create or replace function public.mark_notifications_shown(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform app.require_uid();
  update public.notifications set displayed_at = now()
   where id = any (p_ids[1:50]) and recipient_id = auth.uid() and displayed_at is null;
  get diagnostics n = row_count;
  return n;
end $$;

-- Run by the scheduler (service role / database owner only).
create or replace function public.enqueue_unseen_fallbacks(p_after interval default interval '2 minutes') returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  -- Late is worse than never for alerts: expire anything stuck for 12 hours.
  update public.notification_deliveries
     set status = 'failed', locked_until = null, last_error = 'expired'
   where status in ('pending', 'sending') and created_at < now() - interval '12 hours';

  insert into public.notification_deliveries (notification_id, channel)
  select n.id, 'email'
    from public.notifications n
    join public.profiles p on p.user_id = n.recipient_id
   where n.created_at < now() - p_after
     and n.created_at > now() - interval '12 hours'
     and n.displayed_at is null and n.read_at is null and n.deleted_at is null
     and p.is_active and p.notify_email
     and exists (select 1 from public.notification_deliveries d where d.notification_id = n.id and d.channel = 'push')
     and not exists (select 1 from public.notification_deliveries d where d.notification_id = n.id and d.channel = 'email')
  on conflict (notification_id, channel) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.mark_notifications_shown(uuid[]), public.enqueue_unseen_fallbacks(interval) from public, anon, authenticated;
grant execute on function public.mark_notifications_shown(uuid[]) to authenticated;
grant execute on function public.enqueue_unseen_fallbacks(interval) to service_role;

-- Scheduler (Supabase pg_cron + pg_net). Every minute: queue fallbacks, then —
-- only if something is due — ask the app to send it. The app endpoint only
-- sends deliveries that are already due, so it needs no secret.
-- Skipped where the extensions don't exist (local test database).
do $outer$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_cron with schema pg_catalog;
    create extension if not exists pg_net with schema extensions;
    if exists (select 1 from cron.job where jobname = 'ops-alert-fallback') then
      perform cron.unschedule('ops-alert-fallback');
    end if;
    perform cron.schedule('ops-alert-fallback', '* * * * *', $job$
      select public.enqueue_unseen_fallbacks();
      select net.http_post(
        url := 'https://atmorsops-seven.vercel.app/api/notifications/deliver',
        headers := '{"Content-Type": "application/json"}'::jsonb,
        body := '{}'::jsonb
      )
      where exists (select 1 from public.notification_deliveries
                     where status in ('pending', 'sending') and next_attempt_at <= now()
                       and (locked_until is null or locked_until < now()));
    $job$);
  end if;
exception when others then
  raise warning 'alert fallback scheduler not installed: %', sqlerrm;
end
$outer$;
