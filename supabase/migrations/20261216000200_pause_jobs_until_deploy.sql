-- Corvus was cloned from Ops, whose app_url pointed at the live Ops app. Until
-- Corvus has its own address, clear it and pause every job that calls out
-- (the app's notification endpoints, keep-awake, and the Calendly/content-image
-- edge functions, which Corvus has not deployed). Re-enable after deploy:
--   update app.settings set value = 'https://<corvus address>' where key = 'app_url';
--   select cron.alter_job(jobid, active := true) from cron.job where jobname like 'ops-%';
update app.settings set value = '' where key = 'app_url';
do $outer$
begin
  if not exists (select 1 from pg_namespace where nspname = 'cron') then return; end if;
  perform cron.alter_job(jobid, active := false)
     from cron.job
    where jobname in ('ops-alert-fallback', 'ops-meeting-reminders', 'ops-review-reminders',
                      'ops-daily-notifications', 'ops-keep-awake', 'ops-calendly-sync', 'ops-content-image-sweep');
end
$outer$;
