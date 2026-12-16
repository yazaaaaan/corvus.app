-- Sign-in security: admins see the full email of refused attempts (product
-- decision). Stored only for refused/blocked attempts, admin-only, deleted
-- after 7 days with the rest. Older rows keep their masked form.  Tags: SEC-ABUSE

alter table public.auth_link_attempts add column email text check (char_length(email) <= 320);

drop function public.record_auth_link_attempt(text, text, text, text);
create function public.record_auth_link_attempt(p_ip_hash text, p_email_hash text, p_outcome text, p_email text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_recent int; r record;
begin
  insert into public.auth_link_attempts (ip_hash, email_hash, outcome, email)
  values (p_ip_hash, p_email_hash, p_outcome, case when p_outcome in ('denied', 'blocked') then left(lower(p_email), 320) end);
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

drop function public.recent_refused_sign_ins(integer);
create function public.recent_refused_sign_ins(p_limit integer default 30)
returns table (email text, outcome text, attempts integer, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.memberships where user_id = auth.uid() and role = 'admin' and status = 'active') then
    perform app.fail('OT403', 'admins only');
  end if;
  return query
    select coalesce(a.email, a.email_masked), max(a.outcome), count(*)::int, max(a.created_at)
      from public.auth_link_attempts a
     where a.outcome in ('denied', 'blocked') and a.created_at > now() - interval '7 days'
     group by coalesce(a.email, a.email_masked)
     order by max(a.created_at) desc
     limit least(greatest(p_limit, 1), 100);
end $$;

revoke execute on function public.record_auth_link_attempt(text, text, text, text), public.recent_refused_sign_ins(integer) from public, anon, authenticated;
grant execute on function public.record_auth_link_attempt(text, text, text, text) to service_role;
grant execute on function public.recent_refused_sign_ins(integer) to authenticated;
