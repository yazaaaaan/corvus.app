-- Keep OPS awake during working hours (09:00–23:00 IST = 03:30–17:30 UTC) so
-- nobody waits for the host to wake up. AppSail stops an idle instance after
-- a few minutes; a light page request every 4 minutes keeps one warm.
-- Uses app.base_url(), so it follows the app wherever it is hosted.
-- Tags: UX-PERF

do $outer$
begin
  if not exists (select 1 from pg_namespace where nspname = 'cron') then return; end if;
  perform cron.unschedule(jobname) from cron.job where jobname = 'ops-keep-awake';
  perform cron.schedule('ops-keep-awake', '*/4 3-17 * * *', $job$
    select net.http_get(url := app.base_url() || '/login', timeout_milliseconds := 20000)
    where extract(hour from now() at time zone 'Asia/Kolkata') between 9 and 22;
  $job$);
exception when others then
  raise warning 'keep-awake not scheduled: %', sqlerrm;
end
$outer$;
