-- Guard the public sign-in-link check against bulk probing.   Tags: SEC-ABUSE FR-001
--  * Every attempt is recorded (shared by all server instances) so limits hold.
--  * Emails/IPs are stored only as keyed hashes (HMAC computed by the server);
--    refused attempts also keep a masked email ("jo•••@gmail.com") for admins.
--  * Admins are alerted (at most hourly) when many unknown emails are tried.
--  * Rows older than 7 days are removed as new attempts arrive.

create table public.auth_link_attempts (
  id            bigint generated always as identity primary key,
  ip_hash       text not null check (char_length(ip_hash) = 64),
  email_hash    text not null check (char_length(email_hash) = 64),
  outcome       text not null check (outcome in ('sent', 'checked', 'denied', 'blocked')),
  email_masked  text check (char_length(email_masked) <= 120),
  created_at    timestamptz not null default now()
);
create index auth_link_attempts_ip_idx on public.auth_link_attempts (ip_hash, created_at desc);
create index auth_link_attempts_email_idx on public.auth_link_attempts (email_hash, created_at desc);
create index auth_link_attempts_time_idx on public.auth_link_attempts (created_at);

alter table public.auth_link_attempts enable row level security;
revoke all on public.auth_link_attempts from public, anon, authenticated;
grant select, insert, delete on public.auth_link_attempts to service_role;

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'task_assigned', 'task_unassigned', 'task_submitted', 'task_approved',
  'changes_requested', 'task_reopened', 'task_cancelled',
  'deadline_approaching', 'task_overdue', 'day_closed', 'day_reopened',
  'help_requested', 'help_replied', 'help_solved', 'help_reopened', 'security_alert'));

-- Counts the route needs to decide, for the last hour.
create or replace function public.auth_link_usage(p_ip_hash text, p_email_hash text)
returns table (ip_attempts integer, email_attempts integer, ip_denied_emails integer)
language sql stable security definer set search_path = '' as $$
  select
    (select count(*)::int from public.auth_link_attempts where ip_hash = p_ip_hash and created_at > now() - interval '1 hour'),
    (select count(*)::int from public.auth_link_attempts where email_hash = p_email_hash and created_at > now() - interval '1 hour'),
    (select count(distinct email_hash)::int from public.auth_link_attempts
      where ip_hash = p_ip_hash and outcome = 'denied' and created_at > now() - interval '1 hour')
$$;

-- Record an attempt; alert admins when probing is detected.
create or replace function public.record_auth_link_attempt(p_ip_hash text, p_email_hash text, p_outcome text, p_email_masked text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_recent int; r record;
begin
  insert into public.auth_link_attempts (ip_hash, email_hash, outcome, email_masked)
  values (p_ip_hash, p_email_hash, p_outcome, case when p_outcome in ('denied', 'blocked') then left(p_email_masked, 120) end);
  delete from public.auth_link_attempts where created_at < now() - interval '7 days';

  if p_outcome in ('denied', 'blocked') then
    select count(distinct email_hash) into v_recent from public.auth_link_attempts
     where outcome in ('denied', 'blocked') and created_at > now() - interval '15 minutes';
    if v_recent >= 5 then
      for r in select m.organization_id, m.user_id from public.memberships m join public.profiles p on p.user_id = m.user_id
                where m.role = 'admin' and m.status = 'active' and p.is_active loop
        perform app.notify(r.organization_id, r.user_id, null, 'security_alert',
          jsonb_build_object('title', v_recent || ' sign-in attempts from emails not on the team in 15 minutes'),
          'auth-probe:' || r.user_id || ':' || to_char(now() at time zone 'utc', 'YYYYMMDDHH24'));
      end loop;
    end if;
  end if;
end $$;

-- Admins: recent refused attempts (masked emails only).
create or replace function public.recent_refused_sign_ins(p_limit integer default 30)
returns table (email_masked text, outcome text, attempts integer, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.memberships where user_id = auth.uid() and role = 'admin' and status = 'active') then
    perform app.fail('OT403', 'admins only');
  end if;
  return query
    select a.email_masked, max(a.outcome), count(*)::int, max(a.created_at)
      from public.auth_link_attempts a
     where a.outcome in ('denied', 'blocked') and a.created_at > now() - interval '7 days'
     group by a.email_masked
     order by max(a.created_at) desc
     limit least(greatest(p_limit, 1), 100);
end $$;

revoke execute on function
  public.auth_link_usage(text, text),
  public.record_auth_link_attempt(text, text, text, text),
  public.recent_refused_sign_ins(integer)
from public, anon, authenticated;
grant execute on function public.auth_link_usage(text, text), public.record_auth_link_attempt(text, text, text, text) to service_role;
grant execute on function public.recent_refused_sign_ins(integer) to authenticated;
