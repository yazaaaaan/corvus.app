-- =============================================================================
-- Private attachment storage + realtime publication (Supabase-specific)
-- Tags: FR-014 FR-009 AC-08 SEC-FILES   (PRD §15 File handling)
-- Skipped by the local PGlite test harness (no storage/realtime schemas there).
-- =============================================================================

-- Private bucket: no public URLs, 10 MB cap, MIME allow-list (mirrors
-- register_task_attachment). Downloads use short-lived signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'task-attachments', 'task-attachments', false, 10485760,
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/csv', 'application/zip',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation']
)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Object path: <organization_id>/<task_id>/<uuid>/<filename>
create or replace function app.storage_task_id(p_name text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return (string_to_array(p_name, '/'))[2]::uuid;
exception when others then
  return null;
end $$;
grant execute on function app.storage_task_id(text) to authenticated;

create policy "attachments: read if task readable" on storage.objects for select to authenticated
  using (bucket_id = 'task-attachments' and app.can_read_task(app.storage_task_id(name)));

create policy "attachments: upload by assignee or reviewer" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'task-attachments'
    and array_length(string_to_array(name, '/'), 1) = 4
    and exists (
      select 1 from public.tasks t
       where t.id = app.storage_task_id(name)
         and t.organization_id::text = (string_to_array(name, '/'))[1]
         and t.status <> 'cancelled'
         and app.is_member(t.organization_id)
         and (t.assignee_id = auth.uid() or app.can_review(t.organization_id))
    )
  );
-- No update/delete policies: deliverables are evidence and are not overwritten.

-- Realtime: RLS still applies to postgres_changes subscribers. [FR-009 AC-08]
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.tasks, public.notifications;
  end if;
end $$;
