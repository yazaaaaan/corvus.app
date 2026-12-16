-- Co-owners: people who run a team with the same powers as its owner.
-- Nothing changes for a team until someone is added to app.co_owners.
-- Tags: SEC-AUTHZ

-- People who run the team with the same powers as the team owner. Not exposed
-- through the API; added by whoever runs the database.
create table app.co_owners (
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid not null references public.profiles (user_id) on delete cascade,
  created_at       timestamptz not null default now(),
  primary key (organization_id, user_id)
);
revoke all on app.co_owners from public, anon, authenticated;

-- The team owner and every co-owner.
create or replace function app.team_owners(p_org uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select owner_id from public.organizations where id = p_org and owner_id is not null
  union
  select user_id from app.co_owners where organization_id = p_org
$$;

create or replace function app.is_team_owner(p_org uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and exists (select 1 from app.team_owners(p_org) o where o = p_user)
$$;

-- An admin who is the owner or a co-owner manages the team (with no owner
-- set, any admin does, as before).
create or replace function app.is_team_manager(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role_in(p_org) = 'admin', false)
     and (app.org_owner(p_org) is null or app.is_team_owner(p_org, auth.uid()))
$$;
