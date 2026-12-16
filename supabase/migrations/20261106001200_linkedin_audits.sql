-- Audit: LinkedIn profile audits (scored out of 100, with rewrites) and posts
-- audits (past posts ranked by engagement, with findings), for our own team
-- and for prospects/clients. Same access as Scout: admins and reviewers.
-- The result is computed and checked on the server before it is stored.
-- Writes only through the functions below.  Tags: AUDIT SEC-AUTHZ SEC-INPUT SEC-RLS

create table public.linkedin_audits (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  kind             text not null check (kind in ('profile', 'posts')),
  whose            text not null check (whose in ('own', 'prospect')),
  name             text not null check (char_length(name) between 1 and 120),
  profile_url      text not null default '' check (profile_url = '' or (profile_url ~ '^https://([a-z0-9-]+\.)?linkedin\.com/[^\s]+$' and char_length(profile_url) <= 500)),
  input            text not null check (char_length(input) between 1 and 30000),
  result           jsonb not null default '{}'::jsonb check (octet_length(result::text) <= 200000),
  score            int check (score between 0 and 100),
  finished         boolean not null default false,
  created_by       uuid not null references public.profiles (user_id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index linkedin_audits_org_idx on public.linkedin_audits (organization_id, kind, created_at desc);

alter table public.linkedin_audits enable row level security;
revoke all on public.linkedin_audits from public, anon, authenticated;
grant select on public.linkedin_audits to authenticated;
create policy linkedin_audits_read on public.linkedin_audits for select to authenticated using (app.can_review(organization_id));

create or replace function public.save_linkedin_audit(
  p_organization_id uuid, p_kind text, p_whose text, p_name text, p_profile_url text, p_input text, p_result jsonb, p_score int
) returns public.linkedin_audits
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_audits; v_url text := btrim(coalesce(p_profile_url, ''));
begin
  perform app.require_member(p_organization_id);
  if not app.can_review(p_organization_id) then perform app.fail('OT403', 'admins and reviewers only'); end if;
  if p_kind is null or p_kind not in ('profile', 'posts') then perform app.fail('OT422', 'unknown audit type'); end if;
  if p_whose is null or p_whose not in ('own', 'prospect') then perform app.fail('OT422', 'say whose LinkedIn this is'); end if;
  if v_url <> '' then v_url := app.linkedin_url(v_url); end if;
  if p_input is null or char_length(btrim(p_input)) = 0 then perform app.fail('OT422', 'paste something to audit'); end if;
  insert into public.linkedin_audits (organization_id, kind, whose, name, profile_url, input, result, score, created_by)
  values (p_organization_id, p_kind, p_whose, app.require_text(p_name, 'name', 120), v_url, left(p_input, 30000),
          coalesce(p_result, '{}'::jsonb), p_score, auth.uid())
  returning * into r;
  perform app.audit(p_organization_id, 'linkedin_audit.created', 'linkedin_audit', r.id, jsonb_build_object('kind', p_kind));
  return r;
end $$;

-- Step 2 (rewrites or findings) replaces the result and marks it finished.
create or replace function public.finish_linkedin_audit(p_id uuid, p_result jsonb) returns public.linkedin_audits
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_audits;
begin
  perform app.require_uid();
  select * into r from public.linkedin_audits where id = p_id for update;
  if not found or not app.can_review(r.organization_id) then perform app.fail('OT404', 'audit not found'); end if;
  update public.linkedin_audits set result = coalesce(p_result, '{}'::jsonb), finished = true, updated_at = now()
   where id = r.id returning * into r;
  return r;
end $$;

create or replace function public.delete_linkedin_audit(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_audits;
begin
  perform app.require_uid();
  select * into r from public.linkedin_audits where id = p_id for update;
  if not found or not app.can_review(r.organization_id) then perform app.fail('OT404', 'audit not found'); end if;
  delete from public.linkedin_audits where id = r.id;
  perform app.audit(r.organization_id, 'linkedin_audit.deleted', 'linkedin_audit', r.id, jsonb_build_object('name', r.name));
end $$;

revoke all on function public.save_linkedin_audit(uuid, text, text, text, text, text, jsonb, int) from public, anon;
revoke all on function public.finish_linkedin_audit(uuid, jsonb) from public, anon;
revoke all on function public.delete_linkedin_audit(uuid) from public, anon;
grant execute on function public.save_linkedin_audit(uuid, text, text, text, text, text, jsonb, int) to authenticated;
grant execute on function public.finish_linkedin_audit(uuid, jsonb) to authenticated;
grant execute on function public.delete_linkedin_audit(uuid) to authenticated;
