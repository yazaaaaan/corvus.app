-- Free images get much better: Cloudflare's FLUX.2 [klein] 4B (sharper, and
-- any shape: 1:1, 4:5, 16:9; ~160 of the 10,000 free daily neurons per 4:5
-- image). The old Flux 1 Schnell stays as its automatic fallback, and the
-- function records which model actually made each image.  Tags: CONTENT SEC-AUTHZ

alter table public.content_media drop constraint if exists content_media_model_check;
alter table public.content_media add constraint content_media_model_check
  check (model in ('cf-flux-2-klein', 'cf-flux-1-schnell', 'flux-schnell-image', 'gpt-image-2-text-to-image', 'nano-banana-pro', 'upload'));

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
  if p_model not in ('cf-flux-2-klein', 'cf-flux-1-schnell', 'flux-schnell-image', 'gpt-image-2-text-to-image', 'nano-banana-pro') then
    perform app.fail('OT422', 'unknown model');
  end if;
  if p_aspect_ratio not in ('1:1', '4:5', '16:9') then perform app.fail('OT422', 'unknown shape'); end if;
  if p_model not like 'cf-%' then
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

-- Service role only: the free model fell back to Flux 1 Schnell (square).
create or replace function public.set_content_image_fallback(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.content_media set model = 'cf-flux-1-schnell', aspect_ratio = '1:1', updated_at = now()
   where id = p_id and model = 'cf-flux-2-klein';
$$;
revoke execute on function public.set_content_image_fallback(uuid) from public, anon, authenticated;
grant execute on function public.set_content_image_fallback(uuid) to service_role;
