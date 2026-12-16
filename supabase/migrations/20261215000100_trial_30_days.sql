-- Free trial: 30 days, AI on from the start.
-- Anyone can sign up at /signup, create their own company and use the whole
-- app (AI included, 150 AI actions a month, 5 people) for 30 days without
-- waiting for approval. When the trial ends, AI and new invites stop until a
-- plan is chosen (app.effective_plan already handles this).
-- Tags: BILLING FR-001

alter table public.organizations alter column trial_ends_at set default now() + interval '30 days';

-- Trials already running get the longer window too (never shortened).
update public.organizations
   set trial_ends_at = created_at + interval '30 days'
 where plan = 'trial' and created_via_signup
   and (trial_ends_at is null or trial_ends_at < created_at + interval '30 days');
update public.organizations set ai_enabled = true
 where plan = 'trial' and created_via_signup and trial_ends_at > now();

-- The signed-in user starts their company and owns it. AI is on for the trial.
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
  insert into public.organizations (name, timezone, owner_id, created_via_signup, ai_enabled)
  values (app.require_text(p_name, 'name', 120), p_timezone, v_uid, true, true) returning * into o;
  insert into public.memberships (organization_id, user_id, role) values (o.id, v_uid, 'admin');
  perform app.audit(o.id, 'organization.created', 'organization', o.id, jsonb_build_object('via', 'signup'));
  return o;
end $$;
