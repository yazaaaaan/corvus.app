-- Docs: a shared library of files (PDF, Office docs, images…) and links.
-- Admins add and remove; every active member of the organization can open them.
-- Files live in a private bucket at <organization_id>/<uuid>/<filename>;
-- downloads use short-lived signed URLs.  Tags: SEC-FILES SEC-AUTHZ

create table public.team_docs (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  created_by       uuid not null references public.profiles (user_id),
  title            text not null check (char_length(title) between 1 and 200),
  description      text not null default '' check (char_length(description) <= 1000),
  kind             text not null check (kind in ('file', 'link')),
  url              text check (char_length(url) <= 2000 and url ~ '^https://[^\s]+$'),
  storage_path     text unique check (char_length(storage_path) <= 512),
  filename         text check (char_length(filename) between 1 and 255),
  content_type     text,
  size_bytes       bigint check (size_bytes > 0 and size_bytes <= 26214400),
  created_at       timestamptz not null default now(),
  constraint team_docs_shape check (
    (kind = 'link' and url is not null and storage_path is null)
    or (kind = 'file' and url is null and storage_path is not null and filename is not null and content_type is not null and size_bytes is not null))
);
create index team_docs_org_idx on public.team_docs (organization_id, created_at desc);

alter table public.team_docs enable row level security;
revoke all on public.team_docs from public, anon, authenticated;
grant select on public.team_docs to authenticated;
create policy doc_read on public.team_docs for select to authenticated
  using (app.is_member(organization_id));

create or replace function app.doc_types() returns text[]
language sql immutable set search_path = '' as $$
  select array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/csv', 'application/zip',
    'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation']
$$;

create or replace function public.add_doc_link(p_organization_id uuid, p_title text, p_url text, p_description text default '')
returns public.team_docs
language plpgsql security definer set search_path = '' as $$
declare d public.team_docs; v_url text := btrim(coalesce(p_url, ''));
begin
  perform app.require_admin(p_organization_id);
  if v_url !~ '^https://[^\s]+$' or char_length(v_url) > 2000 then
    perform app.fail('OT422', 'paste a link starting with https://');
  end if;
  insert into public.team_docs (organization_id, created_by, title, description, kind, url)
  values (p_organization_id, auth.uid(), app.require_text(p_title, 'title', 200), left(btrim(coalesce(p_description, '')), 1000), 'link', v_url)
  returning * into d;
  perform app.audit(p_organization_id, 'doc.added', 'team_doc', d.id, jsonb_build_object('title', d.title, 'kind', 'link'));
  return d;
end $$;

create or replace function public.register_doc_file(
  p_organization_id uuid, p_title text, p_storage_path text, p_filename text, p_content_type text, p_size_bytes bigint,
  p_description text default ''
) returns public.team_docs
language plpgsql security definer set search_path = '' as $$
declare d public.team_docs; v_parts text[] := string_to_array(p_storage_path, '/');
begin
  perform app.require_admin(p_organization_id);
  if array_length(v_parts, 1) <> 3 or v_parts[1] <> p_organization_id::text
     or v_parts[2] !~ '^[0-9a-f-]{36}$' or p_storage_path ~ '\.\.' then
    perform app.fail('OT422', 'invalid storage path');
  end if;
  if not (p_content_type = any (app.doc_types())) then perform app.fail('OT422', 'file type not allowed'); end if;
  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 26214400 then
    perform app.fail('OT422', 'file must be between 1 byte and 25 MB');
  end if;
  -- On Supabase, the object must really exist and be owned by the caller.
  if to_regclass('storage.objects') is not null then
    execute 'select 1 from storage.objects where bucket_id = $1 and name = $2 and owner_id = $3::text'
      using 'team-docs', p_storage_path, auth.uid();
    if not found then perform app.fail('OT422', 'uploaded file not found'); end if;
  end if;
  insert into public.team_docs (organization_id, created_by, title, description, kind, storage_path, filename, content_type, size_bytes)
  values (p_organization_id, auth.uid(), app.require_text(p_title, 'title', 200), left(btrim(coalesce(p_description, '')), 1000),
          'file', p_storage_path, app.require_text(p_filename, 'filename', 255), p_content_type, p_size_bytes)
  returning * into d;
  perform app.audit(p_organization_id, 'doc.added', 'team_doc', d.id, jsonb_build_object('title', d.title, 'kind', 'file'));
  return d;
end $$;

-- Returns the removed row so the caller can delete the stored file too.
create or replace function public.delete_doc(p_doc_id uuid) returns public.team_docs
language plpgsql security definer set search_path = '' as $$
declare d public.team_docs;
begin
  perform app.require_uid();
  select * into d from public.team_docs where id = p_doc_id for update;
  if not found or not app.is_member(d.organization_id) then perform app.fail('OT404', 'document not found'); end if;
  perform app.require_admin(d.organization_id);
  delete from public.team_docs where id = d.id;
  perform app.audit(d.organization_id, 'doc.deleted', 'team_doc', d.id, jsonb_build_object('title', d.title));
  return d;
end $$;

revoke execute on function
  public.add_doc_link(uuid, text, text, text),
  public.register_doc_file(uuid, text, text, text, text, bigint, text),
  public.delete_doc(uuid)
from public, anon;
grant execute on function
  public.add_doc_link(uuid, text, text, text),
  public.register_doc_file(uuid, text, text, text, text, bigint, text),
  public.delete_doc(uuid)
to authenticated;
grant execute on function app.doc_types() to authenticated, service_role;

-- Object path: <organization_id>/<uuid>/<filename>
create or replace function app.storage_org_id(p_name text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return (string_to_array(p_name, '/'))[1]::uuid;
exception when others then
  return null;
end $$;
grant execute on function app.storage_org_id(text) to authenticated;

-- Private bucket + storage policies (Supabase only; skipped by the test database).
do $outer$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('team-docs', 'team-docs', false, 26214400, app.doc_types())
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

  execute $p$create policy "team docs: members read" on storage.objects for select to authenticated
    using (bucket_id = 'team-docs'
           and app.is_member(app.storage_org_id(name)))$p$;
  execute $p$create policy "team docs: admins upload" on storage.objects for insert to authenticated
    with check (bucket_id = 'team-docs'
                and array_length(string_to_array(name, '/'), 1) = 3
                and app.is_admin(app.storage_org_id(name)))$p$;
  execute $p$create policy "team docs: admins delete" on storage.objects for delete to authenticated
    using (bucket_id = 'team-docs'
           and app.is_admin(app.storage_org_id(name)))$p$;
end
$outer$;
