-- Multi-company (SaaS) groundwork. Nothing changes for Atmors; each new
-- company gets its own owner, its own Calendly account and its own company
-- profile instead of sharing Atmors' ones.
--
-- 1. Team owner per company: organizations.owner_id replaces the single
--    app.team_owner email. Whoever bootstraps a company owns it.
-- 2. Calendly per company: each company pastes its own personal access token.
--    It is kept encrypted in Supabase Vault (only the id is stored here) and
--    only the service role can read it back. A company linked before this
--    migration keeps using the server's CALENDLY_TOKEN (uses_server_token).
-- 3. Company profile per company: what Scout, Content and Audit say about
--    "us" (name, one-line description, what we sell and proof, booking link).
--    Atmors' current built-in text is copied in, so Atmors' DMs don't change.
-- Tags: FR-002 MEETINGS LEADS SEC-AUTHZ SEC-SECRETS SEC-RLS

-- ============================================================ 1. owner ===
alter table public.organizations add column owner_id uuid references public.profiles (user_id) on delete set null;

-- The current owner (by email) owns every company where they're an active admin.
update public.organizations o set owner_id = p.user_id
  from public.profiles p, public.memberships m
 where app.owner_email() is not null and p.email = app.owner_email()
   and m.organization_id = o.id and m.user_id = p.user_id and m.status = 'active' and m.role = 'admin';

create or replace function app.org_owner(p_org uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select owner_id from public.organizations where id = p_org
$$;

-- With no owner set, any admin manages the team (as before).
create or replace function app.is_team_manager(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role_in(p_org) = 'admin', false)
     and (app.org_owner(p_org) is null or app.org_owner(p_org) = auth.uid())
$$;

create or replace function public.set_member_role(p_organization_id uuid, p_user_id uuid, p_role public.member_role)
returns public.memberships
language plpgsql security definer set search_path = '' as $$
declare m public.memberships; v_old public.member_role;
begin
  perform app.require_team_manager(p_organization_id);
  select * into m from public.memberships where organization_id = p_organization_id and user_id = p_user_id for update;
  if not found then perform app.fail('OT404', 'member not found'); end if;
  if p_role is null then perform app.fail('OT422', 'role is required'); end if;
  if m.role = p_role then return m; end if;
  if p_user_id = app.org_owner(p_organization_id) then
    perform app.fail('OT409', 'the team owner stays an admin');
  end if;
  if m.role = 'admin' then perform app.assert_not_last_admin(p_organization_id, p_user_id); end if;
  v_old := m.role;
  update public.memberships set role = p_role where id = m.id returning * into m;
  perform app.audit(p_organization_id, 'member.role_changed', 'membership', m.id,
    jsonb_build_object('user_id', p_user_id, 'from', v_old, 'to', p_role));
  return m;
end $$;

-- Owner only: hand the company to another active admin.
create or replace function public.transfer_team_ownership(p_organization_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_admin(p_organization_id);
  if app.org_owner(p_organization_id) is distinct from auth.uid() then
    perform app.fail('OT403', 'only the team owner can hand over the team');
  end if;
  if not exists (select 1 from public.memberships where organization_id = p_organization_id and user_id = p_user_id
                   and role = 'admin' and status = 'active' and removed_at is null) then
    perform app.fail('OT422', 'the new owner must be an active admin');
  end if;
  update public.organizations set owner_id = p_user_id where id = p_organization_id;
  perform app.audit(p_organization_id, 'organization.owner_changed', 'organization', p_organization_id,
    jsonb_build_object('from', auth.uid(), 'to', p_user_id));
end $$;
revoke execute on function public.transfer_team_ownership(uuid, uuid) from public, anon;
grant execute on function public.transfer_team_ownership(uuid, uuid) to authenticated;

-- Whoever starts a company owns it.
create or replace function public.bootstrap_organization(p_name text, p_timezone text, p_admin_user_id uuid)
returns public.organizations
language plpgsql security definer set search_path = '' as $$
declare o public.organizations;
begin
  if not app.is_valid_timezone(p_timezone) then perform app.fail('OT422', 'unknown timezone'); end if;
  if not exists (select 1 from public.profiles where user_id = p_admin_user_id) then
    perform app.fail('OT404', 'admin user has no profile; sign in once first');
  end if;
  insert into public.organizations (name, timezone, owner_id)
  values (app.require_text(p_name, 'name', 120), p_timezone, p_admin_user_id) returning * into o;
  insert into public.memberships (organization_id, user_id, role) values (o.id, p_admin_user_id, 'admin');
  insert into public.audit_log (organization_id, actor_id, action, entity_type, entity_id, metadata)
  values (o.id, null, 'organization.bootstrapped', 'organization', o.id, jsonb_build_object('admin_user_id', p_admin_user_id));
  return o;
end $$;

-- ========================================================= 3. profile ===
-- (Before Calendly, so the seed below can find Atmors by its owner.)
create table public.company_profiles (
  organization_id  uuid primary key references public.organizations (id) on delete restrict,
  tagline          text not null default '' check (char_length(tagline) <= 200),
  knowledge        text not null default '' check (char_length(knowledge) <= 8000),
  booking_url      text not null default '' check (booking_url = '' or (booking_url ~ '^https://\S+$' and char_length(booking_url) <= 300)),
  updated_by       uuid references public.profiles (user_id),
  updated_at       timestamptz not null default now()
);
alter table public.company_profiles enable row level security;
revoke all on public.company_profiles from public, anon, authenticated;
grant select on public.company_profiles to authenticated;
create policy company_profiles_read on public.company_profiles for select to authenticated using (app.can_review(organization_id));

create or replace function public.save_company_profile(p_organization_id uuid, p_tagline text, p_knowledge text, p_booking_url text)
returns public.company_profiles
language plpgsql security definer set search_path = '' as $$
declare r public.company_profiles; v_url text := btrim(coalesce(p_booking_url, ''));
begin
  perform app.require_admin(p_organization_id);
  if char_length(coalesce(p_tagline, '')) > 200 then perform app.fail('OT422', 'the one-line description is too long (200 characters at most)'); end if;
  if char_length(coalesce(p_knowledge, '')) > 8000 then perform app.fail('OT422', 'the company details are too long (8,000 characters at most)'); end if;
  if v_url <> '' and (v_url !~ '^https://\S+$' or char_length(v_url) > 300) then
    perform app.fail('OT422', 'the booking link must start with https://');
  end if;
  insert into public.company_profiles as c (organization_id, tagline, knowledge, booking_url, updated_by, updated_at)
  values (p_organization_id, btrim(coalesce(p_tagline, '')), btrim(coalesce(p_knowledge, '')), v_url, auth.uid(), now())
  on conflict (organization_id) do update set tagline = excluded.tagline, knowledge = excluded.knowledge,
    booking_url = excluded.booking_url, updated_by = excluded.updated_by, updated_at = now()
  returning * into r;
  perform app.audit(p_organization_id, 'company_profile.saved', 'organization', p_organization_id);
  return r;
end $$;
revoke execute on function public.save_company_profile(uuid, text, text, text) from public, anon;
grant execute on function public.save_company_profile(uuid, text, text, text) to authenticated;

-- Atmors' built-in text (lib/linkedin/atmors.ts, read from atmors.com on 2026-11-05).
insert into public.company_profiles (organization_id, tagline, knowledge, booking_url)
select o.id, 'a B2B growth agency', $atmors$Atmors (atmors.com) — LinkedIn personal branding for founders, executives and AI leaders. Founder & CEO: Yazan Khan. Clients across the US, UK, UAE and India.

What we do: a done-for-you personal-brand team, LinkedIn only. "You talk. We write, design and post." We handle strategy, ghostwriting in the client's own voice, design (banners, carousels), scheduling and engagement, so clients get known for work they've already done without writing a single post.

Three services:
- Done-for-you content: we write, design and post.
- Follower growth: organic, tracked weekly. No bots, no engagement pods.
- Profile optimization: headline, banner, About and Featured, rebuilt around one goal.

How it works: 1) Audit — we read your profile like a stranger would. 2) Build — content calendar, banner, headline, About, rebuilt around one goal. 3) Post — ghostwritten posts in your voice, scheduled and managed. 4) Grow — weekly numbers, no guessing what's working.

Why Atmors: one team replaces five hires (ghostwriter, designer, newsletter manager, scheduler, engagement handler). We only do LinkedIn. AI for speed, humans for substance: full AI sounds hollow; full human costs five figures a month.

Proof (as published on atmors.com):
- 180,000+ followers gained across clients; 187% average follower growth for founder clients; 100+ brands built; 3 years, LinkedIn only.
- Jeff Ryan (Founder/CEO, Ascend AI Innovations, ex-BlackRock): 8,432 new followers in 31 days (4,486 → 12,918).
- Derek White (automotive retail entrepreneur): 6,593 new followers in 28 days (3,528 → 10,121).
- An AI lead at a venture studio (ex-Google AI DevRel, name confidential): 4,550 new followers in 28 days and 200K+ impressions in one month from organic posts.
- Sairam Sundaresan (AI engineering leader & author): 100K+ followers in 9 months.
- Kevin Dosanjh (Marketing Director, Admiral Media): profile rewritten "from generic to unmissable".

Not published: prices, packages, guarantees, contract terms. Never state or guess any of these; say we cover them on a short call.

Booking: a 20-minute call at https://calendly.com/meet-atmors/20min.$atmors$,
       'https://calendly.com/meet-atmors/20min'
  from public.organizations o
 where o.owner_id is not null
   and exists (select 1 from public.profiles p where p.user_id = o.owner_id and p.email = 'yatharth@atmors.com')
on conflict (organization_id) do nothing;

-- The old single-owner setting is gone.
drop function app.owner_email();
drop table app.team_owner;

-- ======================================================== 2. Calendly ===
alter table public.calendly_sync_state drop column singleton;
alter table public.calendly_sync_state add column uses_server_token boolean not null default false;
alter table public.calendly_sync_state add column token_hint text not null default '' check (char_length(token_hint) <= 8);
-- Linked before today = linked to the server's CALENDLY_TOKEN.
update public.calendly_sync_state set uses_server_token = true;

-- Vault secret ids only; the token itself is encrypted in Vault. No one but
-- these functions can read this table (app schema, no grants).
create table app.calendly_tokens (
  organization_id  uuid primary key references public.organizations (id) on delete cascade,
  secret_id        uuid not null
);
revoke all on app.calendly_tokens from public, anon, authenticated;

-- The server's token now belongs to the companies already using it, never a new one.
drop function public.link_calendly(uuid);

-- Admin: connect this company's own Calendly. The server checks the token
-- with Calendly first and passes the account name it got back.
create or replace function public.connect_calendly(p_organization_id uuid, p_token text, p_account_name text)
returns public.calendly_sync_state
language plpgsql security definer set search_path = '' as $$
declare s public.calendly_sync_state; v_token text := btrim(coalesce(p_token, '')); v_secret uuid; v_name text;
begin
  perform app.require_admin(p_organization_id);
  if char_length(v_token) < 20 or char_length(v_token) > 2000 or v_token ~ '\s' then
    perform app.fail('OT422', 'that does not look like a Calendly personal access token');
  end if;
  v_name := 'calendly_token:' || p_organization_id::text;
  select secret_id into v_secret from app.calendly_tokens where organization_id = p_organization_id;
  if v_secret is not null and exists (select 1 from vault.secrets where id = v_secret) then
    perform vault.update_secret(v_secret, v_token);
  else
    delete from vault.secrets where name = v_name;
    v_secret := vault.create_secret(v_token, v_name, 'Calendly personal access token for one OPS company');
    insert into app.calendly_tokens (organization_id, secret_id) values (p_organization_id, v_secret)
    on conflict (organization_id) do update set secret_id = excluded.secret_id;
  end if;
  insert into public.calendly_sync_state as c (organization_id, linked_by, account_name, uses_server_token, token_hint)
  values (p_organization_id, auth.uid(), app.clean(p_account_name, 200), false, right(v_token, 4))
  on conflict (organization_id) do update set linked_by = excluded.linked_by, linked_at = now(),
    account_name = excluded.account_name, uses_server_token = false, token_hint = excluded.token_hint, last_error = null
  returning * into s;
  perform app.audit(p_organization_id, 'calendly.linked', 'organization', p_organization_id);
  return s;
end $$;
revoke execute on function public.connect_calendly(uuid, text, text) from public, anon;
grant execute on function public.connect_calendly(uuid, text, text) to authenticated;

-- Admin: stop syncing. Meetings already fetched stay.
create or replace function public.disconnect_calendly(p_organization_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_secret uuid;
begin
  perform app.require_admin(p_organization_id);
  delete from app.calendly_tokens where organization_id = p_organization_id returning secret_id into v_secret;
  if v_secret is not null then delete from vault.secrets where id = v_secret; end if;
  delete from public.calendly_sync_state where organization_id = p_organization_id;
  perform app.audit(p_organization_id, 'calendly.unlinked', 'organization', p_organization_id);
end $$;
revoke execute on function public.disconnect_calendly(uuid) from public, anon;
grant execute on function public.disconnect_calendly(uuid) to authenticated;

-- Service role only: every linked company with its token (null = use the
-- server's CALENDLY_TOKEN). Used by the sync and the 30-second check.
create or replace function public.calendly_linked_orgs()
returns table (organization_id uuid, token text, uses_server_token boolean, last_synced_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.organization_id,
         case when s.uses_server_token then null
              else (select d.decrypted_secret from app.calendly_tokens t join vault.decrypted_secrets d on d.id = t.secret_id
                     where t.organization_id = s.organization_id) end,
         s.uses_server_token, s.last_synced_at
    from public.calendly_sync_state s
   order by s.last_synced_at nulls first
$$;
revoke all on function public.calendly_linked_orgs() from public, anon, authenticated;
grant execute on function public.calendly_linked_orgs() to service_role;
