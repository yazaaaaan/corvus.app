-- Host-independent scheduling, ahead of moving OPS off Vercel:
--  * The app's address lives in ONE place (app.settings 'app_url'); every
--    scheduled job builds its URL from it, so switching hosts is one UPDATE.
--  * Vercel's two daily cron jobs move here: the daily notification jobs
--    (03:30 UTC, as before) and the daily Calendly safety sync (02:00 UTC).
-- The address stays the current Vercel one until the switch.
-- Tags: FR-008 FR-015 MEETINGS SEC-SECRETS

create table if not exists app.settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);
revoke all on app.settings from public, anon, authenticated;
insert into app.settings (key, value) values ('app_url', 'https://atmorsops-seven.vercel.app')
on conflict (key) do nothing;

create or replace function app.base_url() returns text
language sql stable security definer set search_path = '' as $$
  select rtrim(value, '/') from app.settings where key = 'app_url';
$$;
revoke all on function app.base_url() from public, anon, authenticated;

-- Calendly's full sync (called by the calendly-watch Edge Function on changes).
-- Only where pg_net exists (not in the local test database).
do $fn$
begin
  if not exists (select 1 from pg_namespace where nspname = 'net') then return; end if;
  execute $f$
    create or replace function public.calendly_trigger_sync() returns bigint
    language sql security definer set search_path = '' as $body$
      select net.http_get(
        url := app.base_url() || '/api/cron/calendly',
        headers := jsonb_build_object('Authorization', 'Bearer ' || (
          select decrypted_secret from vault.decrypted_secrets where name = 'calendly_cron_token')),
        timeout_milliseconds := 30000
      );
    $body$;
  $f$;
  revoke all on function public.calendly_trigger_sync() from public, anon, authenticated;
  grant execute on function public.calendly_trigger_sync() to service_role;
end
$fn$;

do $outer$
begin
  if not (exists (select 1 from pg_namespace where nspname = 'cron') and exists (select 1 from pg_namespace where nspname = 'vault')) then
    return;
  end if;

  -- Push/email delivery: same conditions as before, URL from app.base_url().
  perform cron.unschedule(jobname) from cron.job where jobname in ('ops-alert-fallback', 'ops-meeting-reminders', 'ops-review-reminders', 'ops-daily-notifications', 'ops-daily-calendly');

  perform cron.schedule('ops-alert-fallback', '* * * * *', $job$
    select public.enqueue_unseen_fallbacks();
    select net.http_post(
      url := app.base_url() || '/api/notifications/deliver',
      headers := '{"Content-Type": "application/json"}'::jsonb,
      body := '{}'::jsonb
    )
    where exists (select 1 from public.notification_deliveries
                   where status in ('pending', 'sending') and next_attempt_at <= now()
                     and (locked_until is null or locked_until < now()));
  $job$);

  perform cron.schedule('ops-meeting-reminders', '* * * * *', $job$
    select net.http_post(
      url := app.base_url() || '/api/notifications/deliver',
      headers := '{"Content-Type": "application/json"}'::jsonb,
      body := '{}'::jsonb
    )
    where public.enqueue_meeting_reminders() > 0;
  $job$);

  perform cron.schedule('ops-review-reminders', '*/5 * * * *', $job$
    select net.http_post(
      url := app.base_url() || '/api/notifications/deliver',
      headers := '{"Content-Type": "application/json"}'::jsonb,
      body := '{}'::jsonb
    )
    where public.enqueue_review_reminders() > 0;
  $job$);

  -- Was Vercel Cron "30 3 * * *": daily notification jobs.
  perform cron.schedule('ops-daily-notifications', '30 3 * * *', $job$
    select net.http_get(
      url := app.base_url() || '/api/cron/notifications',
      headers := jsonb_build_object('Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'calendly_cron_token')),
      timeout_milliseconds := 60000
    );
  $job$);

  -- Was Vercel Cron "0 2 * * *": a full Calendly sync once a day as a safety net.
  perform cron.schedule('ops-daily-calendly', '0 2 * * *', $job$ select public.calendly_trigger_sync(); $job$);
exception when others then
  raise warning 'scheduler not updated: %', sqlerrm;
end
$outer$;
