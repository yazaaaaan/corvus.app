-- Billing (Phase 4): plans, trials and subscriptions paid through Dodo Payments
-- (merchant of record). The app never sees card details: Dodo's checkout takes
-- payment and tells us by signed webhook; billing_apply records it.
--
-- Plans:      people   AI actions/month   Content + Audit
--   trial        5          150               yes   (14 days; AI after approval)
--   starter      5          500               no
--   agency      20        2,000               yes
--   comp        20        2,000               yes   (free access given by Atmors)
--   house        -            -               yes   (Atmors)
-- A trial that ends without a paid plan keeps its data, but AI and new invites
-- stop until a plan is chosen. A paid plan switches AI on without approval.
-- Tags: BILLING SEC-AUTHZ SEC-ABUSE

alter table public.organizations add column plan text not null default 'trial'
  check (plan in ('trial', 'starter', 'agency', 'comp', 'house', 'lapsed'));
alter table public.organizations add column trial_ends_at timestamptz;
update public.organizations set plan = 'house' where ai_house;
update public.organizations set plan = 'comp' where not ai_house and not created_via_signup;
update public.organizations set plan = 'trial', trial_ends_at = created_at + interval '14 days' where created_via_signup;
-- Companies that start by sign-up get 14 days from now; the default covers new rows.
alter table public.organizations alter column trial_ends_at set default now() + interval '14 days';

-- Plan → limits (one place). null = no limit.
create or replace function app.plan_limits(p_plan text)
returns table (seats integer, ai_actions integer, content_audit boolean)
language sql immutable set search_path = '' as $$
  select p.seats::integer, p.ai_actions::integer, p.content_audit from (values
    ('trial',   5,    150,  true),
    ('starter', 5,    500,  false),
    ('agency',  20,   2000, true),
    ('comp',    20,   2000, true),
    ('house',   null, null, true),
    ('lapsed',  null, 0,    false)
  ) as p(plan, seats, ai_actions, content_audit) where p.plan = p_plan
$$;

-- The plan in force now: a trial past its end is 'lapsed'.
create or replace function app.effective_plan(p_org uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when o.plan = 'trial' and o.trial_ends_at is not null and o.trial_ends_at <= now() then 'lapsed' else o.plan end
    from public.organizations o where o.id = p_org
$$;

-- New sign-up companies start on the trial's AI allowance.
update public.organizations set ai_monthly_limit = 150 where plan = 'trial';
update public.organizations set ai_monthly_limit = 2000 where plan = 'comp' and ai_monthly_limit = 300;

-- ============================================================ subscriptions ===
create table public.subscriptions (
  organization_id     uuid primary key references public.organizations (id) on delete cascade,
  provider            text not null default 'dodo' check (provider = 'dodo'),
  customer_id         text check (char_length(customer_id) <= 100),
  subscription_id     text unique check (char_length(subscription_id) <= 100),
  product_id          text check (char_length(product_id) <= 100),
  plan                text check (plan in ('starter', 'agency')),
  status              text not null default 'pending' check (char_length(status) <= 30),
  next_billing_at     timestamptz,
  cancel_at_period_end boolean not null default false,
  updated_at          timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
revoke all on public.subscriptions from public, anon, authenticated;
grant select on public.subscriptions to authenticated;
create policy subscriptions_read on public.subscriptions for select to authenticated using (app.is_admin(organization_id));

-- Checkouts we started, so a payment can be matched to its company even if
-- the provider doesn't echo our metadata back.
create table app.billing_checkouts (
  session_id       text primary key check (char_length(session_id) <= 100),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  email            text not null,
  plan             text not null check (plan in ('starter', 'agency')),
  created_by       uuid references public.profiles (user_id) on delete set null,
  created_at       timestamptz not null default now()
);
create index billing_checkouts_email_idx on app.billing_checkouts (lower(email), created_at desc);
-- Webhooks already handled (by webhook-id), so a retry is a no-op.
create table app.billing_events (
  webhook_id   text primary key check (char_length(webhook_id) <= 200),
  type         text not null,
  received_at  timestamptz not null default now()
);
revoke all on app.billing_checkouts, app.billing_events from public, anon, authenticated;

-- Admin (the server, after asking the provider for a checkout): remember it.
create or replace function public.billing_checkout_started(p_organization_id uuid, p_session_id text, p_email text, p_plan text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_admin(p_organization_id);
  if p_plan not in ('starter', 'agency') then perform app.fail('OT422', 'unknown plan'); end if;
  if exists (select 1 from public.organizations where id = p_organization_id and plan in ('house', 'comp')) then
    perform app.fail('OT409', 'this company doesn''t need a paid plan');
  end if;
  insert into app.billing_checkouts (session_id, organization_id, email, plan, created_by)
  values (app.require_text(p_session_id, 'session', 100), p_organization_id, lower(btrim(p_email)), p_plan, auth.uid())
  on conflict (session_id) do nothing;
end $$;
revoke execute on function public.billing_checkout_started(uuid, text, text, text) from public, anon;
grant execute on function public.billing_checkout_started(uuid, text, text, text) to authenticated;

-- Service role (the webhook): record a subscription event and set the plan.
-- p_org may be null: then the company is found by subscription id, or by the
-- latest checkout started with this customer email.
create or replace function public.billing_apply(
  p_webhook_id text, p_type text, p_org uuid, p_email text, p_customer_id text, p_subscription_id text,
  p_plan text, p_status text, p_next_billing_at timestamptz, p_cancel_at_period_end boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_org uuid := p_org; v_paid boolean; v_plan text; v_limits record;
begin
  insert into app.billing_events (webhook_id, type) values (p_webhook_id, left(coalesce(p_type, ''), 60))
  on conflict (webhook_id) do nothing;
  if not found then return jsonb_build_object('duplicate', true); end if;

  if v_org is null and p_subscription_id is not null then
    select organization_id into v_org from public.subscriptions where subscription_id = p_subscription_id;
  end if;
  if v_org is null and p_email is not null then
    select organization_id into v_org from app.billing_checkouts where lower(email) = lower(btrim(p_email))
     order by created_at desc limit 1;
  end if;
  if v_org is null or not exists (select 1 from public.organizations where id = v_org) then
    return jsonb_build_object('unmatched', true);
  end if;
  if p_plan is not null and p_plan not in ('starter', 'agency') then perform app.fail('OT422', 'unknown plan'); end if;

  insert into public.subscriptions as s (organization_id, customer_id, subscription_id, plan, status, next_billing_at, cancel_at_period_end, updated_at)
  values (v_org, p_customer_id, p_subscription_id, p_plan, coalesce(p_status, 'pending'), p_next_billing_at, coalesce(p_cancel_at_period_end, false), now())
  on conflict (organization_id) do update set
    customer_id = coalesce(excluded.customer_id, s.customer_id), subscription_id = coalesce(excluded.subscription_id, s.subscription_id),
    plan = coalesce(excluded.plan, s.plan), status = excluded.status, next_billing_at = coalesce(excluded.next_billing_at, s.next_billing_at),
    cancel_at_period_end = excluded.cancel_at_period_end, updated_at = now();

  -- Active (or in a paid trial) → that plan, AI on. Ended → back to lapsed.
  select plan into v_plan from public.subscriptions where organization_id = v_org;
  v_paid := p_status in ('active', 'past_due');
  if exists (select 1 from public.organizations where id = v_org and plan in ('house', 'comp')) then
    null; -- never downgrade the house company or a complimentary one
  elsif v_paid and v_plan is not null then
    select * into v_limits from app.plan_limits(v_plan);
    update public.organizations set plan = v_plan, ai_enabled = true, ai_monthly_limit = v_limits.ai_actions where id = v_org;
  elsif p_status in ('cancelled', 'expired', 'failed', 'on_hold') then
    update public.organizations set plan = 'lapsed' where id = v_org;
  end if;
  perform app.audit(v_org, 'billing.' || left(coalesce(p_type, 'event'), 40), 'organization', v_org,
    jsonb_build_object('status', p_status, 'plan', v_plan));
  return jsonb_build_object('organization_id', v_org, 'plan', (select plan from public.organizations where id = v_org));
end $$;
revoke all on function public.billing_apply(text, text, uuid, text, text, text, text, text, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.billing_apply(text, text, uuid, text, text, text, text, text, timestamptz, boolean) to service_role;

-- Admins: plan, limits and trial for the Billing section.
create or replace function public.billing_status(p_organization_id uuid)
returns table (plan text, effective_plan text, trial_ends_at timestamptz, seats integer, seats_used integer,
               ai_actions integer, content_audit boolean, sub_status text, next_billing_at timestamptz,
               cancel_at_period_end boolean, has_customer boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_eff text := app.effective_plan(p_organization_id);
begin
  perform app.require_admin(p_organization_id);
  return query
  select o.plan, v_eff, o.trial_ends_at, l.seats, app.seats_used(o.id), o.ai_monthly_limit, l.content_audit,
         s.status, s.next_billing_at, coalesce(s.cancel_at_period_end, false), s.customer_id is not null
    from public.organizations o
    cross join lateral app.plan_limits(v_eff) l
    left join public.subscriptions s on s.organization_id = o.id
   where o.id = p_organization_id;
end $$;

-- Service role: the provider's customer id for the "Manage billing" portal.
create or replace function public.billing_customer(p_organization_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select customer_id from public.subscriptions where organization_id = p_organization_id
$$;
revoke all on function public.billing_customer(uuid) from public, anon, authenticated;
grant execute on function public.billing_customer(uuid) to service_role;

-- Platform admins: set a company's plan by hand (e.g. complimentary for a beta
-- agency, or a longer trial).
create or replace function public.set_company_plan(p_organization_id uuid, p_plan text, p_trial_days integer default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_limits record;
begin
  if not app.is_platform_admin() then perform app.fail('OT403', 'platform admins only'); end if;
  if p_plan not in ('trial', 'starter', 'agency', 'comp', 'lapsed') then perform app.fail('OT422', 'unknown plan'); end if;
  if exists (select 1 from public.organizations where id = p_organization_id and plan = 'house') then
    perform app.fail('OT409', 'the house company keeps its plan');
  end if;
  select * into v_limits from app.plan_limits(p_plan);
  update public.organizations set plan = p_plan,
    trial_ends_at = case when p_plan = 'trial' then now() + make_interval(days => greatest(coalesce(p_trial_days, 14), 1)) else trial_ends_at end,
    ai_monthly_limit = coalesce(v_limits.ai_actions, ai_monthly_limit),
    ai_enabled = case when p_plan in ('comp', 'starter', 'agency') then true else ai_enabled end
   where id = p_organization_id;
  if not found then perform app.fail('OT404', 'company not found'); end if;
  insert into public.audit_log (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_organization_id, auth.uid(), 'organization.plan_set', 'organization', p_organization_id, jsonb_build_object('plan', p_plan, 'trial_days', p_trial_days));
end $$;
revoke execute on function public.set_company_plan(uuid, text, integer) from public, anon;
grant execute on function public.set_company_plan(uuid, text, integer) to authenticated;

-- ================================================================== seats ===
create or replace function app.seats_used(p_org uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select (select count(*) from public.memberships where organization_id = p_org and status = 'active' and removed_at is null)::int
$$;

create or replace function app.check_seats() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_seats int; v_used int; v_pending int;
begin
  select seats into v_seats from app.plan_limits(app.effective_plan(new.organization_id));
  if v_seats is null then
    if app.effective_plan(new.organization_id) = 'lapsed' and tg_table_name = 'invitations' then
      perform app.fail('OT402', 'your trial has ended: choose a plan in Settings → Billing to invite people');
    end if;
    return new;
  end if;
  v_used := app.seats_used(new.organization_id);
  if tg_table_name = 'invitations' then
    select count(*) into v_pending from public.invitations
     where organization_id = new.organization_id and accepted_at is null and revoked_at is null and expires_at > now();
    if v_used + v_pending >= v_seats then
      perform app.fail('OT402', format('your plan has room for %s people: upgrade in Settings → Billing to invite more', v_seats));
    end if;
  elsif new.status = 'active' and new.removed_at is null and (tg_op = 'INSERT' or old.status <> 'active') then
    if v_used >= v_seats then
      perform app.fail('OT402', format('your plan has room for %s people: upgrade in Settings → Billing first', v_seats));
    end if;
  end if;
  return new;
end $$;
create trigger invitations_seats before insert on public.invitations for each row execute function app.check_seats();
create trigger memberships_seats before insert or update of status on public.memberships for each row execute function app.check_seats();

-- ============================================================ AI by plan ===
-- Same as before, plus: a lapsed trial has no AI, and Starter has no Content,
-- Audit or images.
create or replace function app.ai_take(p_org uuid, p_feature text, p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.organizations; v_own boolean; v_used int; v_id uuid; v_plan text; v_limits record;
begin
  select * into o from public.organizations where id = p_org for update;
  if not found then perform app.fail('OT404', 'company not found'); end if;
  v_plan := app.effective_plan(p_org);
  if v_plan = 'lapsed' then perform app.fail('OT402', 'your trial has ended: choose a plan in Settings → Billing to keep using AI'); end if;
  if not o.ai_enabled then perform app.fail('OT403', 'AI features switch on once Atmors approves your company'); end if;
  select * into v_limits from app.plan_limits(v_plan);
  if p_feature in ('content', 'audit', 'image') and not v_limits.content_audit then
    perform app.fail('OT402', 'Content and Audit are on the Agency plan: upgrade in Settings → Billing');
  end if;
  v_own := exists (select 1 from app.ai_keys where organization_id = p_org);
  v_used := app.ai_used_this_month(p_org);
  if not o.ai_house and not v_own and o.ai_monthly_limit is not null and v_used >= o.ai_monthly_limit then
    perform app.fail('OT429', format('Your company has used all %s AI actions included this month. Add your own Gemini key in Settings → AI to keep going, upgrade in Settings → Billing, or wait until the 1st.', o.ai_monthly_limit));
  end if;
  insert into public.ai_events (organization_id, user_id, feature, own_key) values (p_org, p_user, p_feature, v_own and not o.ai_house)
  returning id into v_id;
  return jsonb_build_object('event_id', v_id,
    'route', case when o.ai_house then 'house' when v_own then 'own' else 'shared' end,
    'used', v_used + case when v_own or o.ai_house then 0 else 1 end, 'limit', o.ai_monthly_limit);
end $$;

-- Platform list gains plan + trial end.
drop function public.platform_companies();
create function public.platform_companies()
returns table (id uuid, name text, created_at timestamptz, owner_email text, owner_name text,
               members integer, ai_enabled boolean, created_via_signup boolean,
               ai_house boolean, ai_monthly_limit integer, ai_used integer, ai_own_key boolean,
               plan text, effective_plan text, trial_ends_at timestamptz, sub_status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then perform app.fail('OT403', 'platform admins only'); end if;
  return query
  select o.id, o.name, o.created_at, p.email, p.full_name,
         (select count(*)::int from public.memberships m where m.organization_id = o.id and m.status = 'active' and m.removed_at is null),
         o.ai_enabled, o.created_via_signup, o.ai_house, o.ai_monthly_limit, app.ai_used_this_month(o.id),
         exists (select 1 from app.ai_keys k where k.organization_id = o.id),
         o.plan, app.effective_plan(o.id), o.trial_ends_at, s.status
    from public.organizations o
    left join public.profiles p on p.user_id = o.owner_id
    left join public.subscriptions s on s.organization_id = o.id
   order by o.created_at desc;
end $$;
revoke execute on function public.platform_companies() from public, anon;
grant execute on function public.platform_companies() to authenticated;

-- Companies a platform admin sets up by script start complimentary.
create or replace function public.bootstrap_organization(p_name text, p_timezone text, p_admin_user_id uuid)
returns public.organizations
language plpgsql security definer set search_path = '' as $$
declare o public.organizations;
begin
  if not app.is_valid_timezone(p_timezone) then perform app.fail('OT422', 'unknown timezone'); end if;
  if not exists (select 1 from public.profiles where user_id = p_admin_user_id) then
    perform app.fail('OT404', 'admin user has no profile; sign in once first');
  end if;
  insert into public.organizations (name, timezone, owner_id, ai_enabled, plan, ai_monthly_limit)
  values (app.require_text(p_name, 'name', 120), p_timezone, p_admin_user_id, true, 'comp', 2000) returning * into o;
  insert into public.memberships (organization_id, user_id, role) values (o.id, p_admin_user_id, 'admin');
  insert into public.audit_log (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (o.id, null, 'organization.bootstrapped', 'organization', o.id, jsonb_build_object('admin_user_id', p_admin_user_id));
  return o;
end $$;

-- Sign-up companies start on the trial (14 days, 150 AI actions).
alter table public.organizations alter column ai_monthly_limit set default 150;

-- Read-only helpers may be called by RLS/UI; the rest stay private.
revoke all on function app.check_seats() from public, anon, authenticated;
revoke all on function app.ai_take(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.billing_status(uuid) to authenticated;
revoke execute on function public.billing_status(uuid) from public, anon;
