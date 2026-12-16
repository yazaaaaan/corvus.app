-- Content carousels: one per post, a list of slides (title + body) plus the
-- look (theme, accent colour, optional cover image from the post's images).
-- Gemini drafts the slides; admins edit them; the browser draws the slides
-- and builds the PDF for LinkedIn, so nothing heavy runs on a server.
-- Admins only.  Tags: CONTENT SEC-AUTHZ SEC-INPUT

create table public.content_carousels (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  post_id         uuid not null unique references public.content_posts (id) on delete cascade,
  slides          jsonb not null default '[]'::jsonb check (jsonb_typeof(slides) = 'array' and jsonb_array_length(slides) <= 15),
  theme           text not null default 'light' check (theme in ('light', 'dark', 'bold')),
  accent          text not null default '#4f46e5' check (accent ~ '^#[0-9a-fA-F]{6}$'),
  cover_media_id  uuid references public.content_media (id) on delete set null,
  created_by      uuid not null references public.profiles (user_id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

alter table public.content_carousels enable row level security;
revoke all on public.content_carousels from public, anon, authenticated;
grant select on public.content_carousels to authenticated;
create policy content_carousels_read on public.content_carousels for select to authenticated using (app.is_admin(organization_id));

-- Save (create or replace) a post's carousel. Slides: [{title, body}], 1–15,
-- title 1–120 chars, body up to 400.
create or replace function public.save_content_carousel(
  p_post_id uuid, p_slides jsonb, p_theme text, p_accent text, p_cover_media_id uuid
) returns public.content_carousels
language plpgsql security definer set search_path = '' as $$
declare
  v_post public.content_posts;
  v_clean jsonb := '[]'::jsonb;
  v_slide jsonb;
  r public.content_carousels;
begin
  perform app.require_uid();
  select * into v_post from public.content_posts where id = p_post_id;
  if not found or not app.is_admin(v_post.organization_id) then perform app.fail('OT404', 'post not found'); end if;
  if jsonb_typeof(p_slides) <> 'array' or jsonb_array_length(p_slides) not between 1 and 15 then
    perform app.fail('OT422', 'a carousel has 1 to 15 slides');
  end if;
  for v_slide in select * from jsonb_array_elements(p_slides) loop
    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'title', app.require_text(v_slide->>'title', 'slide title', 120),
      'body', app.clean(v_slide->>'body', 400)));
  end loop;
  if p_theme not in ('light', 'dark', 'bold') then perform app.fail('OT422', 'unknown theme'); end if;
  if p_accent is null or p_accent !~ '^#[0-9a-fA-F]{6}$' then perform app.fail('OT422', 'accent must be a colour like #4f46e5'); end if;
  if p_cover_media_id is not null and not exists (
    select 1 from public.content_media m where m.id = p_cover_media_id and m.post_id = v_post.id and m.status = 'ready') then
    perform app.fail('OT422', 'the cover image must be a ready image of this post');
  end if;
  insert into public.content_carousels (organization_id, post_id, slides, theme, accent, cover_media_id, created_by)
  values (v_post.organization_id, v_post.id, v_clean, p_theme, lower(p_accent), p_cover_media_id, auth.uid())
  on conflict (post_id) do update set slides = excluded.slides, theme = excluded.theme, accent = excluded.accent,
    cover_media_id = excluded.cover_media_id, updated_at = now()
  returning * into r;
  return r;
end $$;

create or replace function public.delete_content_carousel(p_post_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.content_carousels;
begin
  perform app.require_uid();
  select * into r from public.content_carousels where post_id = p_post_id for update;
  if not found or not app.is_admin(r.organization_id) then perform app.fail('OT404', 'carousel not found'); end if;
  delete from public.content_carousels where id = r.id;
end $$;

revoke execute on function public.save_content_carousel(uuid, jsonb, text, text, uuid), public.delete_content_carousel(uuid)
  from public, anon, authenticated;
grant execute on function public.save_content_carousel(uuid, jsonb, text, text, uuid), public.delete_content_carousel(uuid)
  to authenticated;
