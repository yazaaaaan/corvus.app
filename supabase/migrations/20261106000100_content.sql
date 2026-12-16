-- Content: the people we create LinkedIn content for — in-house (our own team
-- members) and clients — and each person's posts moving through
-- Idea → Writing → Design → Review → Scheduled → Posted.
-- Admins only for now (reads and writes); opening it to the team later is a
-- policy change. media_url is a slot for AI-made media (Higgsfield) later.
-- Writes only through the functions below.  Tags: CONTENT SEC-AUTHZ SEC-INPUT SEC-RLS

create table public.content_people (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  kind             text not null check (kind in ('inhouse', 'client')),
  name             text not null check (char_length(name) between 1 and 120),
  linkedin_url     text not null default '' check (linkedin_url = '' or (linkedin_url ~ '^https://([a-z0-9-]+\.)?linkedin\.com/[^\s]+$' and char_length(linkedin_url) <= 500)),
  role             text not null default '' check (char_length(role) <= 200),
  posts_per_week   int not null default 3 check (posts_per_week between 0 and 21),
  status           text not null default 'active' check (status in ('active', 'paused', 'ended')),
  start_date       date,
  writer_id        uuid references public.profiles (user_id),
  designer_id      uuid references public.profiles (user_id),
  notes            text not null default '' check (char_length(notes) <= 2000),
  created_by       uuid not null references public.profiles (user_id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index content_people_org_idx on public.content_people (organization_id, kind, name);

create table public.content_posts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  person_id        uuid not null references public.content_people (id) on delete cascade,
  topic            text not null check (char_length(topic) between 1 and 300),
  stage            text not null default 'idea' check (stage in ('idea', 'writing', 'design', 'review', 'scheduled', 'posted')),
  due_date         date,
  owner_id         uuid references public.profiles (user_id),
  notes            text not null default '' check (char_length(notes) <= 4000),
  post_url         text not null default '' check (post_url = '' or (post_url ~ '^https://[^\s]+$' and char_length(post_url) <= 1000)),
  media_url        text not null default '' check (media_url = '' or (media_url ~ '^https://[^\s]+$' and char_length(media_url) <= 1000)),
  posted_at        timestamptz,
  created_by       uuid not null references public.profiles (user_id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index content_posts_person_idx on public.content_posts (person_id, stage, due_date);
create index content_posts_org_due_idx on public.content_posts (organization_id, due_date);

alter table public.content_people enable row level security;
alter table public.content_posts enable row level security;
revoke all on public.content_people, public.content_posts from public, anon, authenticated;
grant select on public.content_people, public.content_posts to authenticated;
-- Admins only, until the team is given access.
create policy content_people_read on public.content_people for select to authenticated using (app.is_admin(organization_id));
create policy content_posts_read on public.content_posts for select to authenticated using (app.is_admin(organization_id));

-- ------------------------------------------------------------ helpers ------
create or replace function app.content_member_ok(p_org uuid, p_user uuid, p_what text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is not null and not exists (
    select 1 from public.memberships m where m.organization_id = p_org and m.user_id = p_user and m.status = 'active') then
    perform app.fail('OT422', p_what || ' must be an active team member');
  end if;
end $$;

create or replace function app.content_https(p text, p_what text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := btrim(coalesce(p, ''));
begin
  if v <> '' and (v !~ '^https://[^\s]+$' or char_length(v) > 1000) then perform app.fail('OT422', p_what || ' must start with https://'); end if;
  return v;
end $$;

-- ------------------------------------------------------------- people ------
create or replace function public.save_content_person(
  p_organization_id uuid, p_id uuid, p_kind text, p_name text, p_linkedin_url text, p_role text, p_posts_per_week int,
  p_status text, p_start_date date, p_writer_id uuid, p_designer_id uuid, p_notes text
) returns public.content_people
language plpgsql security definer set search_path = '' as $$
declare r public.content_people; v_url text := btrim(coalesce(p_linkedin_url, ''));
begin
  perform app.require_admin(p_organization_id);
  if p_kind is null or p_kind not in ('inhouse', 'client') then perform app.fail('OT422', 'unknown kind'); end if;
  if p_status is null or p_status not in ('active', 'paused', 'ended') then perform app.fail('OT422', 'unknown status'); end if;
  if p_posts_per_week is null or p_posts_per_week < 0 or p_posts_per_week > 21 then perform app.fail('OT422', 'posts per week must be 0 to 21'); end if;
  if v_url <> '' then v_url := app.linkedin_url(v_url); end if;
  perform app.content_member_ok(p_organization_id, p_writer_id, 'the writer');
  perform app.content_member_ok(p_organization_id, p_designer_id, 'the designer');
  if p_id is null then
    insert into public.content_people (organization_id, kind, name, linkedin_url, role, posts_per_week, status, start_date,
                                       writer_id, designer_id, notes, created_by)
    values (p_organization_id, p_kind, app.require_text(p_name, 'name', 120), v_url, app.clean(p_role, 200), p_posts_per_week,
            p_status, p_start_date, p_writer_id, p_designer_id, app.clean(p_notes, 2000), auth.uid())
    returning * into r;
    perform app.audit(p_organization_id, 'content_person.added', 'content_person', r.id);
  else
    update public.content_people set
      kind = p_kind, name = app.require_text(p_name, 'name', 120), linkedin_url = v_url, role = app.clean(p_role, 200),
      posts_per_week = p_posts_per_week, status = p_status, start_date = p_start_date, writer_id = p_writer_id,
      designer_id = p_designer_id, notes = app.clean(p_notes, 2000), updated_at = now()
     where id = p_id and organization_id = p_organization_id
    returning * into r;
    if not found then perform app.fail('OT404', 'person not found'); end if;
    perform app.audit(p_organization_id, 'content_person.updated', 'content_person', r.id);
  end if;
  return r;
end $$;

create or replace function public.delete_content_person(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.content_people;
begin
  perform app.require_uid();
  select * into r from public.content_people where id = p_id for update;
  if not found or not app.is_admin(r.organization_id) then perform app.fail('OT404', 'person not found'); end if;
  delete from public.content_people where id = r.id; -- their posts go with them
  perform app.audit(r.organization_id, 'content_person.deleted', 'content_person', r.id, jsonb_build_object('name', r.name));
end $$;

-- -------------------------------------------------------------- posts ------
create or replace function public.save_content_post(
  p_organization_id uuid, p_id uuid, p_person_id uuid, p_topic text, p_stage text, p_due_date date,
  p_owner_id uuid, p_notes text, p_post_url text, p_media_url text
) returns public.content_posts
language plpgsql security definer set search_path = '' as $$
declare r public.content_posts;
begin
  perform app.require_admin(p_organization_id);
  if not exists (select 1 from public.content_people c where c.id = p_person_id and c.organization_id = p_organization_id) then
    perform app.fail('OT422', 'unknown person');
  end if;
  if p_stage is null or p_stage not in ('idea', 'writing', 'design', 'review', 'scheduled', 'posted') then perform app.fail('OT422', 'unknown stage'); end if;
  perform app.content_member_ok(p_organization_id, p_owner_id, 'the owner');
  if p_id is null then
    insert into public.content_posts (organization_id, person_id, topic, stage, due_date, owner_id, notes, post_url, media_url, posted_at, created_by)
    values (p_organization_id, p_person_id, app.require_text(p_topic, 'topic', 300), p_stage, p_due_date, p_owner_id,
            app.clean(p_notes, 4000), app.content_https(p_post_url, 'the post link'), app.content_https(p_media_url, 'the media link'),
            case when p_stage = 'posted' then now() end, auth.uid())
    returning * into r;
  else
    update public.content_posts set
      person_id = p_person_id, topic = app.require_text(p_topic, 'topic', 300), stage = p_stage, due_date = p_due_date,
      owner_id = p_owner_id, notes = app.clean(p_notes, 4000), post_url = app.content_https(p_post_url, 'the post link'),
      media_url = app.content_https(p_media_url, 'the media link'),
      posted_at = case when p_stage = 'posted' then coalesce(posted_at, now()) end, updated_at = now()
     where id = p_id and organization_id = p_organization_id
    returning * into r;
    if not found then perform app.fail('OT404', 'post not found'); end if;
  end if;
  return r;
end $$;

-- Move a post one step (or to any stage).
create or replace function public.set_content_stage(p_id uuid, p_stage text) returns public.content_posts
language plpgsql security definer set search_path = '' as $$
declare r public.content_posts;
begin
  perform app.require_uid();
  select * into r from public.content_posts where id = p_id for update;
  if not found or not app.is_admin(r.organization_id) then perform app.fail('OT404', 'post not found'); end if;
  if p_stage is null or p_stage not in ('idea', 'writing', 'design', 'review', 'scheduled', 'posted') then perform app.fail('OT422', 'unknown stage'); end if;
  update public.content_posts set stage = p_stage,
    posted_at = case when p_stage = 'posted' then coalesce(posted_at, now()) end, updated_at = now()
   where id = r.id returning * into r;
  return r;
end $$;

create or replace function public.delete_content_post(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.content_posts;
begin
  perform app.require_uid();
  select * into r from public.content_posts where id = p_id for update;
  if not found or not app.is_admin(r.organization_id) then perform app.fail('OT404', 'post not found'); end if;
  delete from public.content_posts where id = r.id;
end $$;

revoke execute on function
  app.content_member_ok(uuid, uuid, text), app.content_https(text, text),
  public.save_content_person(uuid, uuid, text, text, text, text, int, text, date, uuid, uuid, text),
  public.delete_content_person(uuid),
  public.save_content_post(uuid, uuid, uuid, text, text, date, uuid, text, text, text),
  public.set_content_stage(uuid, text), public.delete_content_post(uuid)
from public, anon, authenticated;
grant execute on function
  public.save_content_person(uuid, uuid, text, text, text, text, int, text, date, uuid, uuid, text),
  public.delete_content_person(uuid),
  public.save_content_post(uuid, uuid, uuid, text, text, date, uuid, text, text, text),
  public.set_content_stage(uuid, text), public.delete_content_post(uuid)
to authenticated;
