-- The 30-second Calendly check moves from Vercel to Supabase, to save Vercel's
-- Active CPU quota. pg_cron now calls the calendly-watch Edge Function, which
-- compares Calendly's events with stored meetings and only starts the full
-- Vercel sync (/api/cron/calendly) when something is new or changed.
-- The Vercel URL is taken from the existing job, and the token stays in Vault.
-- Tags: MEETINGS FR-008 SEC-SECRETS

-- Service role only: just record a check that found nothing new.
create or replace function public.calendly_mark_checked(p_organization_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.calendly_sync_state set last_synced_at = now(), last_error = null where organization_id = p_organization_id;
$$;
revoke all on function public.calendly_mark_checked(uuid) from public, anon, authenticated;
grant execute on function public.calendly_mark_checked(uuid) to service_role;

do $outer$
declare
  v_cmd text;
  v_url text;
begin
  if not (exists (select 1 from pg_namespace where nspname = 'cron')
          and exists (select 1 from cron.job where jobname = 'ops-calendly-sync')) then
    return;
  end if;
  select command into v_cmd from cron.job where jobname = 'ops-calendly-sync';
  v_url := substring(v_cmd from 'url := ''(https://[^'']+/api/cron/calendly)''');
  if v_url is null then
    raise warning 'Calendly watch not installed: could not read the Vercel URL from the current job';
    return;
  end if;

  -- Service role only: start the full sync on Vercel (what the job did before).
  execute format($f$
    create or replace function public.calendly_trigger_sync() returns bigint
    language sql security definer set search_path = '' as $body$
      select net.http_get(
        url := %L,
        headers := jsonb_build_object('Authorization', 'Bearer ' || (
          select decrypted_secret from vault.decrypted_secrets where name = 'calendly_cron_token')),
        timeout_milliseconds := 30000
      );
    $body$;
  $f$, v_url);
  revoke all on function public.calendly_trigger_sync() from public, anon, authenticated;
  grant execute on function public.calendly_trigger_sync() to service_role;

  perform cron.unschedule('ops-calendly-sync');
  perform cron.schedule('ops-calendly-sync', '30 seconds', $job$
    select net.http_post(
      url := 'https://lwthabhjwmirvhjcsyle.supabase.co/functions/v1/calendly-watch',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'calendly_cron_token')),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    );
  $job$);
exception when others then
  raise warning 'Calendly watch not installed: %', sqlerrm;
end
$outer$;
