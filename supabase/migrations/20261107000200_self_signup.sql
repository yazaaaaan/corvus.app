-- Self sign-up for new companies, with AI switched on per company by the
-- platform admin (Atmors) until usage limits and billing exist.
--
--   /signup (public) -> record_signup (service role) + confirmation email
--   confirmation link -> /onboarding -> create_my_company -> owner + admin
--   /platform (platform admins only) -> set_company_ai
--
-- * Only an email that signed up may create a company, and only one.
-- * organizations.ai_enabled gates Scout, Content, Audit and images. Every
--   company that exists today keeps AI on.
-- Tags: FR-001 FR-002 SEC-AUTHZ SEC-ABUSE

-- ============================================================= AI gate ===
alter table public.organizations add column ai_enabled boolean not null default false;
alter table public.organizations add column created_via_signup boolean not null default false;
update public.organizations set ai_enabled = true;

create or replace function app.ai_enabled(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select ai_enabled from public.organizations where id = p_org), false)
$$;

-- Images: same checks as before, plus the AI gate.
create or replace function public.start_content_image(p_post_id uuid, p_model text, p_aspect_ratio text, p_prompt text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_post public.content_posts;
  r public.content_media;
begin
  perform app.require_uid();
  select * into v_post from public.content_posts where id = p_post_id;
  if not found or not app.is_admin(v_post.organization_id) then perform app.fail('OT404', 'post not found'); end if;
  if not app.ai_enabled(v_post.organization_id) then
    perform app.fail('OT403', 'AI features are switched on once your company is approved');
  end if;
  if p_model not in ('cf-flux-2-klein', 'cf-flux-2-klein-9b', 'cf-flux-2-dev', 'cf-lucid-origin', 'cf-phoenix', 'cf-flux-1-schnell') then
    perform app.fail('OT422', 'unknown model');
  end if;
  if p_aspect_ratio not in ('1:1', '4:5', '16:9') then perform app.fail('OT422', 'unknown shape'); end if;
  insert into public.content_media (organization_id, post_id, model, aspect_ratio, prompt, created_by)
  values (v_post.organization_id, v_post.id, p_model, case when p_model = 'cf-flux-1-schnell' then '1:1' else p_aspect_ratio end,
          app.require_text(p_prompt, 'prompt', 6000), auth.uid())
  returning * into r;
  perform app.audit(r.organization_id, 'content_image.started', 'content_post', v_post.id, jsonb_build_object('model', p_model));
  return jsonb_build_object('id', r.id, 'organization_id', r.organization_id, 'callback_token', r.callback_token);
end $$;

-- ===================================================== platform admins ===
create table app.platform_admins (
  user_id  uuid primary key references public.profiles (user_id) on delete cascade
);
revoke all on app.platform_admins from public, anon, authenticated;
insert into app.platform_admins (user_id) select user_id from public.profiles where email = 'yatharth@atmors.com';

create or replace function app.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.platform_admins a join public.profiles p on p.user_id = a.user_id
                  where a.user_id = auth.uid() and p.is_active)
$$;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$ select app.is_platform_admin() $$;
revoke execute on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

-- Platform admins: every company, newest first.
create or replace function public.platform_companies()
returns table (id uuid, name text, created_at timestamptz, owner_email text, owner_name text,
               members integer, ai_enabled boolean, created_via_signup boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then perform app.fail('OT403', 'platform admins only'); end if;
  return query
  select o.id, o.name, o.created_at, p.email, p.full_name,
         (select count(*)::int from public.memberships m where m.organization_id = o.id and m.status = 'active' and m.removed_at is null),
         o.ai_enabled, o.created_via_signup
    from public.organizations o left join public.profiles p on p.user_id = o.owner_id
   order by o.created_at desc;
end $$;
revoke execute on function public.platform_companies() from public, anon;
grant execute on function public.platform_companies() to authenticated;

create or replace function public.set_company_ai(p_organization_id uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then perform app.fail('OT403', 'platform admins only'); end if;
  if p_enabled is null then perform app.fail('OT422', 'enabled is required'); end if;
  update public.organizations set ai_enabled = p_enabled where id = p_organization_id;
  if not found then perform app.fail('OT404', 'company not found'); end if;
  insert into public.audit_log (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_organization_id, auth.uid(), case when p_enabled then 'organization.ai_enabled' else 'organization.ai_disabled' end,
          'organization', p_organization_id, '{}'::jsonb);
end $$;
revoke execute on function public.set_company_ai(uuid, boolean) from public, anon;
grant execute on function public.set_company_ai(uuid, boolean) to authenticated;

-- ============================================================= sign-up ===
create table app.signups (
  email         text primary key check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  company_name  text not null default '' check (char_length(company_name) <= 120),
  created_at    timestamptz not null default now(),
  used_at       timestamptz
);
revoke all on app.signups from public, anon, authenticated;

-- Service role only (the /api/auth/signup route, after its rate limits).
create or replace function public.record_signup(p_email text, p_company_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 320 then perform app.fail('OT422', 'a valid email is required'); end if;
  insert into app.signups (email, company_name) values (v_email, left(btrim(coalesce(p_company_name, '')), 120))
  on conflict (email) do update set company_name = case when app.signups.used_at is null then excluded.company_name else app.signups.company_name end;
end $$;
revoke all on function public.record_signup(text, text) from public, anon, authenticated;
grant execute on function public.record_signup(text, text) to service_role;

-- Service role only: did this email sign up (and not create its company yet)?
create or replace function public.signup_pending(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.signups where email = lower(btrim(coalesce(p_email, ''))) and used_at is null)
$$;
revoke all on function public.signup_pending(text) from public, anon, authenticated;
grant execute on function public.signup_pending(text) to service_role;

-- The signed-in user: may they create a company, and with what suggested name?
create or replace function public.my_signup() returns table (company_name text)
language sql stable security definer set search_path = '' as $$
  select s.company_name from app.signups s join auth.users u on lower(u.email) = s.email
   where u.id = auth.uid() and u.email_confirmed_at is not null and s.used_at is null
$$;
revoke execute on function public.my_signup() from public, anon;
grant execute on function public.my_signup() to authenticated;

-- The signed-in user starts their company and owns it. AI stays off until approved.
create or replace function public.create_my_company(p_name text, p_timezone text) returns public.organizations
language plpgsql security definer set search_path = '' as $$
declare o public.organizations; v_email text; v_uid uuid := app.require_uid();
begin
  if not app.is_valid_timezone(p_timezone) then perform app.fail('OT422', 'unknown timezone'); end if;
  if not exists (select 1 from public.profiles where user_id = v_uid and is_active) then
    perform app.fail('OT403', 'this account is not active');
  end if;
  select lower(u.email) into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  -- Claim the sign-up atomically: one company per sign-up, even with two clicks.
  update app.signups set used_at = now() where email = v_email and used_at is null;
  if v_email is null or not found then perform app.fail('OT403', 'sign up first to create a company'); end if;
  insert into public.organizations (name, timezone, owner_id, created_via_signup)
  values (app.require_text(p_name, 'name', 120), p_timezone, v_uid, true) returning * into o;
  insert into public.memberships (organization_id, user_id, role) values (o.id, v_uid, 'admin');
  perform app.audit(o.id, 'organization.created', 'organization', o.id, jsonb_build_object('via', 'signup'));
  return o;
end $$;
revoke execute on function public.create_my_company(text, text) from public, anon;
grant execute on function public.create_my_company(text, text) to authenticated;

-- Companies the platform admin creates by script (npm run bootstrap) are approved.
create or replace function public.bootstrap_organization(p_name text, p_timezone text, p_admin_user_id uuid)
returns public.organizations
language plpgsql security definer set search_path = '' as $$
declare o public.organizations;
begin
  if not app.is_valid_timezone(p_timezone) then perform app.fail('OT422', 'unknown timezone'); end if;
  if not exists (select 1 from public.profiles where user_id = p_admin_user_id) then
    perform app.fail('OT404', 'admin user has no profile; sign in once first');
  end if;
  insert into public.organizations (name, timezone, owner_id, ai_enabled)
  values (app.require_text(p_name, 'name', 120), p_timezone, p_admin_user_id, true) returning * into o;
  insert into public.memberships (organization_id, user_id, role) values (o.id, p_admin_user_id, 'admin');
  insert into public.audit_log (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (o.id, null, 'organization.bootstrapped', 'organization', o.id, jsonb_build_object('admin_user_id', p_admin_user_id));
  return o;
end $$;

-- ============================================ sign-in security, platform ===
-- Refused sign-ins aren't tied to any company, so only platform admins see
-- them (alerts and the Settings list). Before this, every admin of every
-- company was alerted, which would show one company's strangers to another.
create or replace function public.record_auth_link_attempt(p_ip_hash text, p_email_hash text, p_outcome text, p_email text default null, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_recent int; r record; v_email text := left(lower(p_email), 320);
begin
  insert into public.auth_link_attempts (ip_hash, email_hash, outcome, email)
  values (p_ip_hash, p_email_hash, p_outcome, case when p_outcome in ('denied', 'blocked') then v_email end);
  delete from public.auth_link_attempts where created_at < now() - interval '7 days';

  -- One alert per platform admin, in their first active company.
  if p_outcome = 'denied' and v_email is not null then
    for r in select distinct on (m.user_id) m.organization_id, m.user_id
               from public.memberships m join public.profiles p on p.user_id = m.user_id join app.platform_admins a on a.user_id = m.user_id
              where m.role = 'admin' and m.status = 'active' and p.is_active order by m.user_id, m.created_at loop
      perform app.notify(r.organization_id, r.user_id, null, 'sign_in_refused',
        jsonb_build_object('title', v_email, 'email', v_email, 'reason', coalesce(p_reason, 'not_invited')),
        'refused:' || r.user_id || ':' || p_email_hash || ':' || to_char(now() at time zone 'utc', 'YYYYMMDDHH24'));
    end loop;
  end if;

  if p_outcome in ('denied', 'blocked') then
    select count(distinct email_hash) into v_recent from public.auth_link_attempts
     where outcome in ('denied', 'blocked') and created_at > now() - interval '15 minutes';
    if v_recent >= 5 then
      for r in select distinct on (m.user_id) m.organization_id, m.user_id
                 from public.memberships m join public.profiles p on p.user_id = m.user_id join app.platform_admins a on a.user_id = m.user_id
                where m.role = 'admin' and m.status = 'active' and p.is_active order by m.user_id, m.created_at loop
        perform app.notify(r.organization_id, r.user_id, null, 'security_alert',
          jsonb_build_object('title', v_recent || ' sign-in attempts from emails not on the team in 15 minutes'),
          'auth-probe:' || r.user_id || ':' || to_char(now() at time zone 'utc', 'YYYYMMDDHH24'));
      end loop;
    end if;
  end if;
end $$;
revoke execute on function public.record_auth_link_attempt(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_auth_link_attempt(text, text, text, text, text) to service_role;

create or replace function public.recent_refused_sign_ins(p_limit integer default 30)
returns table (email text, outcome text, attempts integer, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then perform app.fail('OT403', 'platform admins only'); end if;
  return query
    select coalesce(a.email, a.email_masked), max(a.outcome), count(*)::int, max(a.created_at)
      from public.auth_link_attempts a
     where a.outcome in ('denied', 'blocked') and a.created_at > now() - interval '7 days'
     group by coalesce(a.email, a.email_masked)
     order by max(a.created_at) desc
     limit least(greatest(p_limit, 1), 100);
end $$;
