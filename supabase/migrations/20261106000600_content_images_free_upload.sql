-- Content images, two more sources:
--  * cf-flux-1-schnell: Cloudflare Workers AI's free Flux model (10,000
--    neurons/day free; square only), run by the content-image Edge Function.
--  * upload: an image an admin made elsewhere (e.g. the Gemini app) and
--    uploads straight to the private bucket from the browser.
-- The 40-a-day cap now counts only the paid Muapi models.  Tags: CONTENT SEC-AUTHZ SEC-FILES

alter table public.content_media drop constraint if exists content_media_model_check;
alter table public.content_media add constraint content_media_model_check
  check (model in ('cf-flux-1-schnell', 'flux-schnell-image', 'gpt-image-2-text-to-image', 'nano-banana-pro', 'upload'));
alter table public.content_media drop constraint if exists content_media_aspect_ratio_check;
alter table public.content_media add constraint content_media_aspect_ratio_check
  check (aspect_ratio in ('1:1', '4:5', '16:9', 'original'));

create or replace function public.start_content_image(p_post_id uuid, p_model text, p_aspect_ratio text, p_prompt text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_post public.content_posts;
  r public.content_media;
  v_today int;
begin
  perform app.require_uid();
  select * into v_post from public.content_posts where id = p_post_id;
  if not found or not app.is_admin(v_post.organization_id) then perform app.fail('OT404', 'post not found'); end if;
  if p_model not in ('cf-flux-1-schnell', 'flux-schnell-image', 'gpt-image-2-text-to-image', 'nano-banana-pro') then perform app.fail('OT422', 'unknown model'); end if;
  if p_aspect_ratio not in ('1:1', '4:5', '16:9') then perform app.fail('OT422', 'unknown shape'); end if;
  if p_model <> 'cf-flux-1-schnell' then
    select count(*) into v_today from public.content_media
     where organization_id = v_post.organization_id and status <> 'failed'
       and model in ('flux-schnell-image', 'gpt-image-2-text-to-image', 'nano-banana-pro')
       and created_at > now() - interval '24 hours';
    if v_today >= 40 then perform app.fail('OT409', 'Daily paid-image limit reached (40 in 24 hours). Use the free model or try later.'); end if;
  end if;
  insert into public.content_media (organization_id, post_id, model, aspect_ratio, prompt, created_by)
  values (v_post.organization_id, v_post.id, p_model, case when p_model = 'cf-flux-1-schnell' then '1:1' else p_aspect_ratio end,
          app.require_text(p_prompt, 'prompt', 6000), auth.uid())
  returning * into r;
  perform app.audit(r.organization_id, 'content_image.started', 'content_post', v_post.id, jsonb_build_object('model', p_model));
  return jsonb_build_object('id', r.id, 'organization_id', r.organization_id, 'callback_token', r.callback_token);
end $$;

-- Admin: record an image they uploaded to <org>/<post>/<uuid>.<png|jpg|webp>.
create or replace function public.register_content_upload(p_post_id uuid, p_path text) returns public.content_media
language plpgsql security definer set search_path = '' as $$
declare
  v_post public.content_posts;
  r public.content_media;
begin
  perform app.require_uid();
  select * into v_post from public.content_posts where id = p_post_id;
  if not found or not app.is_admin(v_post.organization_id) then perform app.fail('OT404', 'post not found'); end if;
  if p_path is null or p_path !~ ('^' || v_post.organization_id::text || '/' || v_post.id::text || '/[0-9a-f-]{36}\.(png|jpg|webp)$') then
    perform app.fail('OT422', 'bad upload path');
  end if;
  if to_regclass('storage.objects') is not null then
    execute 'select 1 from storage.objects where bucket_id = $1 and name = $2' using 'content-media', p_path;
    if not found then perform app.fail('OT422', 'the file was not uploaded'); end if;
  end if;
  insert into public.content_media (organization_id, post_id, model, aspect_ratio, prompt, status, storage_path, created_by)
  values (v_post.organization_id, v_post.id, 'upload', 'original', 'Uploaded image', 'ready', p_path, auth.uid())
  returning * into r;
  return r;
end $$;
revoke execute on function public.register_content_upload(uuid, text) from public, anon, authenticated;
grant execute on function public.register_content_upload(uuid, text) to authenticated;

-- Admins may upload into their own organization's folder for one of its posts.
do $outer$
begin
  if to_regclass('storage.objects') is null then return; end if;
  execute $p$create policy "content media: admins upload" on storage.objects for insert to authenticated
    with check (bucket_id = 'content-media'
                and array_length(string_to_array(name, '/'), 1) = 3
                and app.is_admin(app.storage_org_id(name))
                and exists (select 1 from public.content_posts p
                             where p.id::text = (string_to_array(name, '/'))[2]
                               and p.organization_id = app.storage_org_id(name)))$p$;
end
$outer$;
