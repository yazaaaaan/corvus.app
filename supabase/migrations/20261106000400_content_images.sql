-- Content images made with kie.ai (GPT Image 2 / Nano Banana Pro). Runs on
-- Supabase, not Vercel: the content-image Edge Function starts the job, kie.ai
-- calls it back when the image is ready, and the function copies the image
-- into the private content-media bucket (kie deletes its copy after 14 days).
-- A once-a-minute sweep catches any callback that never arrives. Admins only.
-- Spending guard: at most 40 images per organization per day (failed ones
-- don't count; kie doesn't charge for them).  Tags: CONTENT SEC-AUTHZ SEC-FILES SEC-SECRETS

create table public.content_media (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  post_id         uuid not null references public.content_posts (id) on delete cascade,
  model           text not null check (model in ('gpt-image-2-text-to-image', 'nano-banana-pro')),
  aspect_ratio    text not null check (aspect_ratio in ('1:1', '4:5', '16:9')),
  prompt          text not null check (char_length(prompt) between 1 and 6000),
  status          text not null default 'pending' check (status in ('pending', 'ready', 'failed')),
  task_id         text check (char_length(task_id) <= 200),
  callback_token  text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  storage_path    text check (char_length(storage_path) <= 500),
  error           text check (char_length(error) <= 500),
  credits         numeric,
  created_by      uuid not null references public.profiles (user_id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index content_media_post_idx on public.content_media (post_id, created_at desc);
create index content_media_pending_idx on public.content_media (status, created_at) where status = 'pending';

alter table public.content_media enable row level security;
revoke all on public.content_media from public, anon, authenticated;
-- Every column except the callback token.
grant select (id, organization_id, post_id, model, aspect_ratio, prompt, status, task_id, storage_path, error, credits, created_by, created_at, updated_at)
  on public.content_media to authenticated;
create policy content_media_read on public.content_media for select to authenticated using (app.is_admin(organization_id));

-- Admin (via the Edge Function, with their own session): open a job.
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
  if p_model not in ('gpt-image-2-text-to-image', 'nano-banana-pro') then perform app.fail('OT422', 'unknown model'); end if;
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

-- Admin: remove an image (the app then deletes the file from storage).
create or replace function public.delete_content_image(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare r public.content_media;
begin
  perform app.require_uid();
  select * into r from public.content_media where id = p_id for update;
  if not found or not app.is_admin(r.organization_id) then perform app.fail('OT404', 'image not found'); end if;
  delete from public.content_media where id = r.id;
  return r.storage_path;
end $$;

-- Service role only (the Edge Function): record the kie task, finish a job,
-- check a callback's token, list jobs the sweep should look at.
create or replace function public.set_content_image_task(p_id uuid, p_task_id text, p_error text) returns void
language sql security definer set search_path = '' as $$
  update public.content_media set
    task_id = coalesce(app.clean(p_task_id, 200), task_id),
    status = case when p_error is not null then 'failed' else status end,
    error = app.clean(p_error, 500), updated_at = now()
   where id = p_id;
$$;

create or replace function public.finish_content_image(p_id uuid, p_ok boolean, p_storage_path text, p_error text, p_credits numeric)
returns void
language sql security definer set search_path = '' as $$
  update public.content_media set
    status = case when p_ok then 'ready' else 'failed' end,
    storage_path = case when p_ok then app.clean(p_storage_path, 500) end,
    error = case when p_ok then null else coalesce(app.clean(p_error, 500), 'The image could not be made.') end,
    credits = p_credits, updated_at = now()
   where id = p_id and status = 'pending';
$$;

create or replace function public.content_image_job(p_id uuid, p_token text)
returns table (id uuid, organization_id uuid, post_id uuid, task_id text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.organization_id, m.post_id, m.task_id from public.content_media m
   where m.id = p_id and m.status = 'pending' and m.task_id is not null and m.callback_token = p_token;
$$;

create or replace function public.content_images_to_sweep()
returns table (id uuid, organization_id uuid, post_id uuid, task_id text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.id, m.organization_id, m.post_id, m.task_id, m.created_at from public.content_media m
   where m.status = 'pending' and m.created_at < now() - interval '90 seconds'
   order by m.created_at limit 20;
$$;

revoke execute on function
  public.start_content_image(uuid, text, text, text), public.delete_content_image(uuid),
  public.set_content_image_task(uuid, text, text), public.finish_content_image(uuid, boolean, text, text, numeric),
  public.content_image_job(uuid, text), public.content_images_to_sweep()
from public, anon, authenticated;
grant execute on function public.start_content_image(uuid, text, text, text), public.delete_content_image(uuid) to authenticated;
grant execute on function
  public.set_content_image_task(uuid, text, text), public.finish_content_image(uuid, boolean, text, text, numeric),
  public.content_image_job(uuid, text), public.content_images_to_sweep()
to service_role;

-- Private bucket: <organization_id>/<post_id>/<media_id>.png. Admins read
-- (signed URLs) and delete; only the Edge Function (service role) writes.
do $outer$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('content-media', 'content-media', false, 20971520, array['image/png', 'image/jpeg', 'image/webp'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
  execute $p$create policy "content media: admins read" on storage.objects for select to authenticated
    using (bucket_id = 'content-media' and app.is_admin(app.storage_org_id(name)))$p$;
  execute $p$create policy "content media: admins delete" on storage.objects for delete to authenticated
    using (bucket_id = 'content-media' and app.is_admin(app.storage_org_id(name)))$p$;
end
$outer$;

-- Sweep: once a minute, only while a job has waited over 90 s for its callback.
do $outer$
begin
  if not (exists (select 1 from pg_namespace where nspname = 'cron') and exists (select 1 from pg_namespace where nspname = 'vault')) then
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'ops-content-image-sweep') then
    perform cron.unschedule('ops-content-image-sweep');
  end if;
  perform cron.schedule('ops-content-image-sweep', '* * * * *', $job$
    select net.http_post(
      url := 'https://lwthabhjwmirvhjcsyle.supabase.co/functions/v1/content-image?sweep=1',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'calendly_cron_token')),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    )
    where exists (select 1 from public.content_media where status = 'pending' and created_at < now() - interval '90 seconds');
  $job$);
exception when others then
  raise warning 'content image sweep not installed: %', sqlerrm;
end
$outer$;
