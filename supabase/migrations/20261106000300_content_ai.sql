-- Content, AI writing: each person gets a voice profile (how they sound, what
-- they post about, who reads them, what to avoid, examples of their posts) and
-- each post gets the post text itself (draft) plus the idea's angle. Gemini
-- writes drafts and suggests ideas in the app; these functions only store
-- what comes back. Still admins only.  Tags: CONTENT SEC-AUTHZ SEC-INPUT

alter table public.content_people
  add column voice        text not null default '' check (char_length(voice) <= 4000),
  add column pillars      text not null default '' check (char_length(pillars) <= 2000),
  add column audience     text not null default '' check (char_length(audience) <= 1000),
  add column avoid        text not null default '' check (char_length(avoid) <= 1000),
  add column sample_posts text not null default '' check (char_length(sample_posts) <= 15000);

alter table public.content_posts
  add column draft        text not null default '' check (char_length(draft) <= 3000),
  add column draft_source text check (draft_source in ('ai', 'manual')),
  add column angle        text not null default '' check (char_length(angle) <= 600);

-- Newlines matter in these fields (paragraphs, line breaks of a post), so
-- they are only trimmed at the ends, never collapsed.
create or replace function public.save_content_voice(
  p_id uuid, p_voice text, p_pillars text, p_audience text, p_avoid text, p_sample_posts text
) returns public.content_people
language plpgsql security definer set search_path = '' as $$
declare r public.content_people;
begin
  perform app.require_uid();
  select * into r from public.content_people where id = p_id for update;
  if not found or not app.is_admin(r.organization_id) then perform app.fail('OT404', 'person not found'); end if;
  update public.content_people set
    voice = app.clean(p_voice, 4000), pillars = app.clean(p_pillars, 2000), audience = app.clean(p_audience, 1000),
    avoid = app.clean(p_avoid, 1000), sample_posts = app.clean(p_sample_posts, 15000), updated_at = now()
   where id = r.id returning * into r;
  perform app.audit(r.organization_id, 'content_person.voice_updated', 'content_person', r.id);
  return r;
end $$;

-- Save the post text (written by Gemini or by a person). A post still at
-- Idea moves to Writing once it has text.
create or replace function public.save_content_draft(p_id uuid, p_draft text, p_source text) returns public.content_posts
language plpgsql security definer set search_path = '' as $$
declare r public.content_posts;
begin
  perform app.require_uid();
  select * into r from public.content_posts where id = p_id for update;
  if not found or not app.is_admin(r.organization_id) then perform app.fail('OT404', 'post not found'); end if;
  if p_source is null or p_source not in ('ai', 'manual') then perform app.fail('OT422', 'unknown source'); end if;
  update public.content_posts set
    draft = app.clean(p_draft, 3000),
    draft_source = case when app.clean(p_draft, 3000) = '' then null else p_source end,
    stage = case when r.stage = 'idea' and app.clean(p_draft, 3000) <> '' then 'writing' else r.stage end,
    updated_at = now()
   where id = r.id returning * into r;
  return r;
end $$;

-- Add Gemini's ideas to a person's board, at Idea: [{topic, angle, due_date}].
create or replace function public.add_content_ideas(p_person_id uuid, p_ideas jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_person public.content_people;
  v_idea jsonb;
  n int := 0;
begin
  perform app.require_uid();
  select * into v_person from public.content_people where id = p_person_id;
  if not found or not app.is_admin(v_person.organization_id) then perform app.fail('OT404', 'person not found'); end if;
  if jsonb_typeof(p_ideas) <> 'array' or jsonb_array_length(p_ideas) > 10 then perform app.fail('OT422', 'at most 10 ideas'); end if;
  for v_idea in select * from jsonb_array_elements(p_ideas) loop
    insert into public.content_posts (organization_id, person_id, topic, angle, stage, due_date, created_by)
    values (v_person.organization_id, v_person.id, app.require_text(v_idea->>'topic', 'topic', 300), app.clean(v_idea->>'angle', 600),
            'idea', nullif(v_idea->>'due_date', '')::date, auth.uid());
    n := n + 1;
  end loop;
  perform app.audit(v_person.organization_id, 'content_ideas.added', 'content_person', v_person.id, jsonb_build_object('count', n));
  return n;
end $$;

revoke execute on function
  public.save_content_voice(uuid, text, text, text, text, text),
  public.save_content_draft(uuid, text, text),
  public.add_content_ideas(uuid, jsonb)
from public, anon, authenticated;
grant execute on function
  public.save_content_voice(uuid, text, text, text, text, text),
  public.save_content_draft(uuid, text, text),
  public.add_content_ideas(uuid, jsonb)
to authenticated;
