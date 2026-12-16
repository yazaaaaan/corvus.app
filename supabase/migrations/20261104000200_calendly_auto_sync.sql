-- Fetch new Calendly bookings every 2 minutes from the database's own
-- scheduler (pg_cron + pg_net), so "new meeting booked" alerts (push + email)
-- arrive even when nobody has OPS open on any device.
--
-- The job calls GET /api/cron/calendly with a random token that lives only in
-- Supabase Vault (encrypted); the route checks it with calendly_cron_token_ok().
-- No secret is written in this file, and nothing has to be copied into Vercel.
-- Tags: MEETINGS FR-008 SEC-SECRETS

-- Service role only: is this the scheduler's token?
create or replace function public.calendly_cron_token_ok(p_token text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare ok boolean;
begin
  if p_token is null or length(p_token) < 32 then return false; end if;
  select exists (select 1 from vault.decrypted_secrets where name = 'calendly_cron_token' and decrypted_secret = p_token) into ok;
  return coalesce(ok, false);
exception when others then
  return false; -- no Vault (e.g. local tests): only CRON_SECRET works
end $$;
revoke all on function public.calendly_cron_token_ok(text) from public, anon, authenticated;
grant execute on function public.calendly_cron_token_ok(text) to service_role;

do $outer$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and exists (select 1 from pg_namespace where nspname = 'vault') then
    create extension if not exists pg_cron with schema pg_catalog;
    create extension if not exists pg_net with schema extensions;
    -- 64 random hex characters, created once and kept on later runs.
    if not exists (select 1 from vault.secrets where name = 'calendly_cron_token') then
      perform vault.create_secret(
        replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
        'calendly_cron_token', 'OPS scheduler -> /api/cron/calendly');
    end if;
    if exists (select 1 from cron.job where jobname = 'ops-calendly-sync') then
      perform cron.unschedule('ops-calendly-sync');
    end if;
    perform cron.schedule('ops-calendly-sync', '*/2 * * * *', $job$
      select net.http_get(
        url := 'https://atmorsops-seven.vercel.app/api/cron/calendly',
        headers := jsonb_build_object('Authorization', 'Bearer ' || (
          select decrypted_secret from vault.decrypted_secrets where name = 'calendly_cron_token')),
        timeout_milliseconds := 30000
      );
    $job$);
  end if;
exception when others then
  raise warning 'Calendly auto-sync scheduler not installed: %', sqlerrm;
end
$outer$;
