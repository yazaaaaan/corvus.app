-- Content images switch from kie.ai to Muapi.ai (user's choice). Same flow:
-- the content-image Edge Function starts the job, Muapi calls back, the image
-- is copied into the private content-media bucket. Models (Muapi endpoint
-- names): flux-schnell-image (cheap drafts), gpt-image-2-text-to-image,
-- nano-banana-pro. Cost is now stored in US dollars, as Muapi reports it.
-- Tags: CONTENT SEC-AUTHZ

alter table public.content_media drop constraint if exists content_media_model_check;
alter table public.content_media add constraint content_media_model_check
  check (model in ('flux-schnell-image', 'gpt-image-2-text-to-image', 'nano-banana-pro'));
alter table public.content_media add column if not exists cost_usd numeric;
grant select (cost_usd) on public.content_media to authenticated;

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
  if p_model not in ('flux-schnell-image', 'gpt-image-2-text-to-image', 'nano-banana-pro') then perform app.fail('OT422', 'unknown model'); end if;
  if p_aspect_ratio not in ('1:1', '4:5', '16:9') then perform app.fail('OT422', 'unknown shape'); end if;
  select count(*) into v_today from public.content_media
   where organization_id = v_post.organization_id and status <> 'failed' and created_at > now() - interval '24 hours';
  if v_today >= 40 then perform app.fail('OT409', 'Daily image limit reached (40 in 24 hours). Try again later.'); end if;
  insert into public.content_media (organization_id, post_id, model, aspect_ratio, prompt, created_by)
  values (v_post.organization_id, v_post.id, p_model, p_aspect_ratio, app.require_text(p_prompt, 'prompt', 6000), auth.uid())
  returning * into r;
  perform app.audit(r.organization_id, 'content_image.started', 'content_post', v_post.id, jsonb_build_object('model', p_model));
  return jsonb_build_object('id', r.id, 'organization_id', r.organization_id, 'callback_token', r.callback_token);
end $$;

-- Service role only: finish a job (cost in USD).
create or replace function public.finish_content_image(p_id uuid, p_ok boolean, p_storage_path text, p_error text, p_credits numeric)
returns void
language sql security definer set search_path = '' as $$
  update public.content_media set
    status = case when p_ok then 'ready' else 'failed' end,
    storage_path = case when p_ok then app.clean(p_storage_path, 500) end,
    error = case when p_ok then null else coalesce(app.clean(p_error, 500), 'The image could not be made.') end,
    cost_usd = p_credits, updated_at = now()
   where id = p_id and status = 'pending';
$$;
