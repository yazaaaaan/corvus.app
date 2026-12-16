-- Scout niches (e.g. Fintech, AI). Every prospect can belong to one niche;
-- the Scout page filters by niche. Admins and reviewers add niches; admins
-- rename and delete them (deleting leaves its prospects without a niche).
-- Existing prospects go under "Fintech".  Tags: LEADS SEC-AUTHZ SEC-INPUT SEC-RLS

create table public.linkedin_niches (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  name             text not null check (char_length(name) between 1 and 40),
  created_by       uuid not null references public.profiles (user_id),
  created_at       timestamptz not null default now()
);
create unique index linkedin_niches_name_idx on public.linkedin_niches (organization_id, lower(name));
alter table public.linkedin_niches enable row level security;
revoke all on public.linkedin_niches from public, anon, authenticated;
grant select on public.linkedin_niches to authenticated;
create policy linkedin_niches_read on public.linkedin_niches for select to authenticated using (app.can_review(organization_id));

alter table public.linkedin_leads add column niche_id uuid references public.linkedin_niches (id) on delete set null;
create index linkedin_leads_niche_idx on public.linkedin_leads (organization_id, niche_id);

-- The prospects already added are fintech.
insert into public.linkedin_niches (organization_id, name, created_by)
select distinct on (l.organization_id) l.organization_id, 'Fintech', l.created_by
  from public.linkedin_leads l order by l.organization_id, l.created_at;
update public.linkedin_leads l set niche_id = n.id
  from public.linkedin_niches n where n.organization_id = l.organization_id and n.name = 'Fintech' and l.niche_id is null;

-- ------------------------------------------------------------ functions ----
create or replace function app.linkedin_niche_ok(p_org uuid, p_niche uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_niche is not null and not exists (select 1 from public.linkedin_niches n where n.id = p_niche and n.organization_id = p_org) then
    perform app.fail('OT422', 'unknown niche');
  end if;
end $$;

create or replace function public.add_linkedin_niche(p_organization_id uuid, p_name text) returns public.linkedin_niches
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_niches; v text := app.require_text(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'), 'niche', 40);
begin
  perform app.require_member(p_organization_id);
  if not app.can_review(p_organization_id) then perform app.fail('OT403', 'admins and reviewers only'); end if;
  if exists (select 1 from public.linkedin_niches n where n.organization_id = p_organization_id and lower(n.name) = lower(v)) then
    perform app.fail('OT409', 'that niche already exists');
  end if;
  insert into public.linkedin_niches (organization_id, name, created_by) values (p_organization_id, v, auth.uid()) returning * into r;
  perform app.audit(p_organization_id, 'linkedin_niche.added', 'linkedin_niche', r.id, jsonb_build_object('name', v));
  return r;
end $$;

create or replace function public.rename_linkedin_niche(p_id uuid, p_name text) returns public.linkedin_niches
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_niches; v text := app.require_text(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'), 'niche', 40);
begin
  perform app.require_uid();
  select * into r from public.linkedin_niches where id = p_id for update;
  if not found or not app.can_review(r.organization_id) then perform app.fail('OT404', 'niche not found'); end if;
  perform app.require_admin(r.organization_id);
  if exists (select 1 from public.linkedin_niches n where n.organization_id = r.organization_id and lower(n.name) = lower(v) and n.id <> r.id) then
    perform app.fail('OT409', 'that niche already exists');
  end if;
  update public.linkedin_niches set name = v where id = r.id returning * into r;
  return r;
end $$;

create or replace function public.delete_linkedin_niche(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_niches;
begin
  perform app.require_uid();
  select * into r from public.linkedin_niches where id = p_id for update;
  if not found or not app.can_review(r.organization_id) then perform app.fail('OT404', 'niche not found'); end if;
  perform app.require_admin(r.organization_id);
  delete from public.linkedin_niches where id = r.id; -- its prospects keep going, with no niche
  perform app.audit(r.organization_id, 'linkedin_niche.deleted', 'linkedin_niche', r.id, jsonb_build_object('name', r.name));
end $$;

-- Add or edit a prospect, now with its niche (null = no niche).
drop function public.save_linkedin_lead(uuid, uuid, text, text, text, text, text, text, text, uuid, text);
create or replace function public.save_linkedin_lead(
  p_organization_id uuid, p_id uuid, p_name text, p_profile_url text, p_company text, p_headline text,
  p_about text, p_recent_posts text, p_buying_signal text, p_outreach_id uuid, p_notes text, p_niche_id uuid default null
) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v_url text;
begin
  perform app.require_member(p_organization_id);
  if not app.can_review(p_organization_id) then perform app.fail('OT403', 'admins and reviewers only'); end if;
  v_url := app.linkedin_url(p_profile_url);
  if p_outreach_id is not null and not exists (
    select 1 from public.outreach_ids i where i.id = p_outreach_id and i.organization_id = p_organization_id) then
    perform app.fail('OT422', 'unknown sending ID');
  end if;
  perform app.linkedin_niche_ok(p_organization_id, p_niche_id);
  if exists (select 1 from public.linkedin_leads l where l.organization_id = p_organization_id and l.profile_url = v_url
             and (p_id is null or l.id <> p_id)) then
    perform app.fail('OT409', 'this person is already on the list');
  end if;
  if p_id is null then
    insert into public.linkedin_leads (organization_id, name, profile_url, company, headline, about, recent_posts,
                                       buying_signal, outreach_id, notes, niche_id, created_by)
    values (p_organization_id, app.require_text(p_name, 'name', 120), v_url, app.clean(p_company, 200), app.clean(p_headline, 300),
            app.clean(p_about, 3000), app.clean(p_recent_posts, 6000), app.require_text(p_buying_signal, 'buying signal', 300),
            p_outreach_id, app.clean(p_notes, 1000), p_niche_id, auth.uid())
    returning * into r;
    perform app.audit(p_organization_id, 'linkedin_lead.added', 'linkedin_lead', r.id);
  else
    r := app.linkedin_lead_for_update(p_id);
    if r.organization_id <> p_organization_id then perform app.fail('OT404', 'prospect not found'); end if;
    update public.linkedin_leads set
      name = app.require_text(p_name, 'name', 120), profile_url = v_url, company = app.clean(p_company, 200),
      headline = app.clean(p_headline, 300), about = app.clean(p_about, 3000), recent_posts = app.clean(p_recent_posts, 6000),
      buying_signal = app.require_text(p_buying_signal, 'buying signal', 300),
      outreach_id = case when status = 'new' or (status = 'skipped' and coalesce(prev_status, 'new') = 'new') then p_outreach_id else outreach_id end,
      notes = app.clean(p_notes, 1000), niche_id = p_niche_id, updated_at = now()
     where id = r.id returning * into r;
    perform app.audit(p_organization_id, 'linkedin_lead.updated', 'linkedin_lead', r.id);
  end if;
  return r;
end $$;

revoke execute on function
  app.linkedin_niche_ok(uuid, uuid),
  public.add_linkedin_niche(uuid, text), public.rename_linkedin_niche(uuid, text), public.delete_linkedin_niche(uuid),
  public.save_linkedin_lead(uuid, uuid, text, text, text, text, text, text, text, uuid, text, uuid)
from public, anon, authenticated;
grant execute on function
  public.add_linkedin_niche(uuid, text), public.rename_linkedin_niche(uuid, text), public.delete_linkedin_niche(uuid),
  public.save_linkedin_lead(uuid, uuid, text, text, text, text, text, text, text, uuid, text, uuid)
to authenticated;
