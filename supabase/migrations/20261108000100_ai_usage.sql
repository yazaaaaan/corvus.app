-- AI usage and limits per company (Phase 3).
--
-- * Every AI request (a DM draft, a post, an audit step, an image) is one
--   "AI action", taken with ai_take before the call and refunded with
--   ai_refund if the call fails, so companies only spend on what worked.
-- * The house company (Atmors) runs Scout on its own key and has no limit.
-- * Other companies run on the shared key up to ai_monthly_limit actions a
--   calendar month (UTC), or on their own Gemini key (kept in Vault) with no
--   limit from us. They never touch the house key.
-- Tags: SEC-AUTHZ SEC-SECRETS SEC-ABUSE

alter table public.organizations add column ai_house boolean not null default false;
alter table public.organizations add column ai_monthly_limit integer check (ai_monthly_limit is null or ai_monthly_limit >= 0);
-- Atmors (the company that already has AI on) is the house; new companies start at 300.
update public.organizations set ai_house = true where ai_enabled and not created_via_signup;
update public.organizations set ai_monthly_limit = 300 where not ai_house;
alter table public.organizations alter column ai_monthly_limit set default 300;

create table public.ai_events (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid references public.profiles (user_id) on delete set null,
  feature          text not null check (feature in ('scout', 'content', 'audit', 'image')),
  own_key          boolean not null default false,
  created_at       timestamptz not null default now(),
  refunded_at      timestamptz
);
create index ai_events_org_month_idx on public.ai_events (organization_id, created_at) where refunded_at is null;
alter table public.ai_events enable row level security;
revoke all on public.ai_events from public, anon, authenticated;

-- Own Gemini key: the secret is in Vault; only the hint is readable.
create table app.ai_keys (
  organization_id  uuid primary key references public.organizations (id) on delete cascade,
  secret_id        uuid not null,
  key_hint         text not null default '' check (char_length(key_hint) <= 8),
  added_by         uuid references public.profiles (user_id) on delete set null,
  added_at         timestamptz not null default now()
);
revoke all on app.ai_keys from public, anon, authenticated;

create or replace function app.ai_used_this_month(p_org uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.ai_events
   where organization_id = p_org and refunded_at is null and not own_key
     and created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'
$$;

-- Take one AI action for the caller's company, or refuse with a clear reason.
-- Returns {event_id, route: 'house' | 'shared' | 'own', used, limit}.
create or replace function app.ai_take(p_org uuid, p_feature text, p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.organizations; v_own boolean; v_used int; v_id uuid;
begin
  -- Serialise takes per company so two clicks can't both slip under the limit.
  select * into o from public.organizations where id = p_org for update;
  if not found then perform app.fail('OT404', 'company not found'); end if;
  if not o.ai_enabled then perform app.fail('OT403', 'AI features switch on once Atmors approves your company'); end if;
  v_own := exists (select 1 from app.ai_keys where organization_id = p_org);
  v_used := app.ai_used_this_month(p_org);
  if not o.ai_house and not v_own and o.ai_monthly_limit is not null and v_used >= o.ai_monthly_limit then
    perform app.fail('OT429', format('Your company has used all %s AI actions included this month. Add your own Gemini key in Settings → AI to keep going, or wait until the 1st.', o.ai_monthly_limit));
  end if;
  insert into public.ai_events (organization_id, user_id, feature, own_key) values (p_org, p_user, p_feature, v_own and not o.ai_house)
  returning id into v_id;
  return jsonb_build_object('event_id', v_id,
    'route', case when o.ai_house then 'house' when v_own then 'own' else 'shared' end,
    'used', v_used + case when v_own or o.ai_house then 0 else 1 end, 'limit', o.ai_monthly_limit);
end $$;

create or replace function public.ai_take(p_organization_id uuid, p_feature text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if app.role_in(p_organization_id) is null then perform app.fail('OT403', 'not a member of this company'); end if;
  if p_feature not in ('scout', 'content', 'audit') then perform app.fail('OT422', 'unknown AI feature'); end if;
  return app.ai_take(p_organization_id, p_feature, auth.uid());
end $$;
revoke execute on function public.ai_take(uuid, text) from public, anon;
grant execute on function public.ai_take(uuid, text) to authenticated;

-- A failed AI call gives its action back: once, by the person who took it, within 15 minutes.
create or replace function public.ai_refund(p_event_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.ai_events set refunded_at = now()
   where id = p_event_id and user_id = auth.uid() and refunded_at is null and created_at > now() - interval '15 minutes'
$$;
revoke execute on function public.ai_refund(uuid) from public, anon;
grant execute on function public.ai_refund(uuid) to authenticated;

-- Admins: this month's use, the limit, and the own-key hint.
create or replace function public.ai_status(p_organization_id uuid)
returns table (used integer, monthly_limit integer, house boolean, enabled boolean, key_hint text, key_added_at timestamptz,
               by_feature jsonb, own_key_actions integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_admin(p_organization_id);
  return query
  select app.ai_used_this_month(o.id), o.ai_monthly_limit, o.ai_house, o.ai_enabled, k.key_hint, k.added_at,
         coalesce((select jsonb_object_agg(f.feature, f.n) from (
           select e.feature, count(*)::int n from public.ai_events e
            where e.organization_id = o.id and e.refunded_at is null
              and e.created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'
            group by e.feature) f), '{}'::jsonb),
         (select count(*)::int from public.ai_events e where e.organization_id = o.id and e.refunded_at is null and e.own_key
             and e.created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc')
    from public.organizations o left join app.ai_keys k on k.organization_id = o.id
   where o.id = p_organization_id;
end $$;
revoke execute on function public.ai_status(uuid) from public, anon;
grant execute on function public.ai_status(uuid) to authenticated;

-- Admins: add or replace the company's own Gemini key (the server checks it with Google first).
create or replace function public.set_company_ai_key(p_organization_id uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_key text := btrim(coalesce(p_key, '')); v_secret uuid; v_name text := 'gemini_key:' || p_organization_id::text;
begin
  perform app.require_admin(p_organization_id);
  if exists (select 1 from public.organizations where id = p_organization_id and ai_house) then
    perform app.fail('OT409', 'this company uses the house keys');
  end if;
  if char_length(v_key) < 20 or char_length(v_key) > 300 or v_key ~ '\s' then perform app.fail('OT422', 'that does not look like a Gemini API key'); end if;
  select secret_id into v_secret from app.ai_keys where organization_id = p_organization_id;
  if v_secret is not null and exists (select 1 from vault.secrets where id = v_secret) then
    perform vault.update_secret(v_secret, v_key);
  else
    delete from vault.secrets where name = v_name;
    v_secret := vault.create_secret(v_key, v_name, 'Gemini API key for one OPS company');
  end if;
  insert into app.ai_keys (organization_id, secret_id, key_hint, added_by) values (p_organization_id, v_secret, right(v_key, 4), auth.uid())
  on conflict (organization_id) do update set secret_id = excluded.secret_id, key_hint = excluded.key_hint, added_by = excluded.added_by, added_at = now();
  perform app.audit(p_organization_id, 'ai.key_added', 'organization', p_organization_id);
end $$;
revoke execute on function public.set_company_ai_key(uuid, text) from public, anon;
grant execute on function public.set_company_ai_key(uuid, text) to authenticated;

create or replace function public.remove_company_ai_key(p_organization_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_secret uuid;
begin
  perform app.require_admin(p_organization_id);
  delete from app.ai_keys where organization_id = p_organization_id returning secret_id into v_secret;
  if v_secret is not null then delete from vault.secrets where id = v_secret; end if;
  perform app.audit(p_organization_id, 'ai.key_removed', 'organization', p_organization_id);
end $$;
revoke execute on function public.remove_company_ai_key(uuid) from public, anon;
grant execute on function public.remove_company_ai_key(uuid) to authenticated;

-- Service role only: the company's own key, decrypted, for the server's AI call.
create or replace function public.company_ai_key(p_organization_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select d.decrypted_secret from app.ai_keys k join vault.decrypted_secrets d on d.id = k.secret_id
   where k.organization_id = p_organization_id
$$;
revoke all on function public.company_ai_key(uuid) from public, anon, authenticated;
grant execute on function public.company_ai_key(uuid) to service_role;

-- ======================================================= platform admin ===
drop function public.platform_companies();
create function public.platform_companies()
returns table (id uuid, name text, created_at timestamptz, owner_email text, owner_name text,
               members integer, ai_enabled boolean, created_via_signup boolean,
               ai_house boolean, ai_monthly_limit integer, ai_used integer, ai_own_key boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then perform app.fail('OT403', 'platform admins only'); end if;
  return query
  select o.id, o.name, o.created_at, p.email, p.full_name,
         (select count(*)::int from public.memberships m where m.organization_id = o.id and m.status = 'active' and m.removed_at is null),
         o.ai_enabled, o.created_via_signup, o.ai_house, o.ai_monthly_limit, app.ai_used_this_month(o.id),
         exists (select 1 from app.ai_keys k where k.organization_id = o.id)
    from public.organizations o left join public.profiles p on p.user_id = o.owner_id
   order by o.created_at desc;
end $$;
revoke execute on function public.platform_companies() from public, anon;
grant execute on function public.platform_companies() to authenticated;

create or replace function public.set_company_ai_limit(p_organization_id uuid, p_limit integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then perform app.fail('OT403', 'platform admins only'); end if;
  if p_limit is not null and (p_limit < 0 or p_limit > 1000000) then perform app.fail('OT422', 'limit must be between 0 and 1,000,000'); end if;
  update public.organizations set ai_monthly_limit = p_limit where id = p_organization_id;
  if not found then perform app.fail('OT404', 'company not found'); end if;
  insert into public.audit_log (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_organization_id, auth.uid(), 'organization.ai_limit_set', 'organization', p_organization_id, jsonb_build_object('limit', p_limit));
end $$;
revoke execute on function public.set_company_ai_limit(uuid, integer) from public, anon;
grant execute on function public.set_company_ai_limit(uuid, integer) to authenticated;

-- ============================================================== images ===
-- Images count as AI actions too (always on the shared Cloudflare account).
alter table public.content_media add column ai_event_id uuid references public.ai_events (id) on delete set null;

create or replace function public.start_content_image(p_post_id uuid, p_model text, p_aspect_ratio text, p_prompt text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_post public.content_posts;
  r public.content_media;
  v_take jsonb;
begin
  perform app.require_uid();
  select * into v_post from public.content_posts where id = p_post_id;
  if not found or not app.is_admin(v_post.organization_id) then perform app.fail('OT404', 'post not found'); end if;
  if p_model not in ('cf-flux-2-klein', 'cf-flux-2-klein-9b', 'cf-flux-2-dev', 'cf-lucid-origin', 'cf-phoenix', 'cf-flux-1-schnell') then
    perform app.fail('OT422', 'unknown model');
  end if;
  if p_aspect_ratio not in ('1:1', '4:5', '16:9') then perform app.fail('OT422', 'unknown shape'); end if;
  -- AI gate + monthly limit (an own Gemini key doesn't pay for images).
  v_take := app.ai_take(v_post.organization_id, 'image', auth.uid());
  if v_take ->> 'route' = 'own' then
    update public.ai_events set own_key = false where id = (v_take ->> 'event_id')::uuid;
    if exists (select 1 from public.organizations o where o.id = v_post.organization_id and o.ai_monthly_limit is not null
                 and app.ai_used_this_month(o.id) > o.ai_monthly_limit) then
      update public.ai_events set refunded_at = now() where id = (v_take ->> 'event_id')::uuid;
      perform app.fail('OT429', 'Images use your monthly AI actions, and they''re used up. They come back on the 1st.');
    end if;
  end if;
  insert into public.content_media (organization_id, post_id, model, aspect_ratio, prompt, created_by, ai_event_id)
  values (v_post.organization_id, v_post.id, p_model, case when p_model = 'cf-flux-1-schnell' then '1:1' else p_aspect_ratio end,
          app.require_text(p_prompt, 'prompt', 6000), auth.uid(), (v_take ->> 'event_id')::uuid)
  returning * into r;
  perform app.audit(r.organization_id, 'content_image.started', 'content_post', v_post.id, jsonb_build_object('model', p_model));
  return jsonb_build_object('id', r.id, 'organization_id', r.organization_id, 'callback_token', r.callback_token);
end $$;

-- A failed image gives its action back.
create or replace function public.finish_content_image(p_id uuid, p_ok boolean, p_storage_path text, p_error text, p_credits numeric)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_event uuid;
begin
  update public.content_media set
    status = case when p_ok then 'ready' else 'failed' end,
    storage_path = case when p_ok then app.clean(p_storage_path, 500) end,
    error = case when p_ok then null else coalesce(app.clean(p_error, 500), 'The image could not be made.') end,
    cost_usd = p_credits, updated_at = now()
   where id = p_id and status = 'pending'
  returning ai_event_id into v_event;
  if not p_ok and v_event is not null then
    update public.ai_events set refunded_at = now() where id = v_event and refunded_at is null;
  end if;
end $$;

-- Internal helpers: only callable from the functions above, never directly.
revoke all on function app.ai_take(uuid, text, uuid) from public, anon, authenticated;
revoke all on function app.ai_used_this_month(uuid) from public, anon, authenticated;

-- Security fix: internal functions that change data (notify, audit, log_event,
-- …) were executable by any signed-in user, so one company's user could send
-- alerts to, or write audit entries in, another company. Only the database's
-- own functions (which run as owner) and triggers use them, so users lose
-- direct access. Read-only checks used by row-level security stay callable.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'app' and p.provolatile = 'v' and p.prosecdef loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
