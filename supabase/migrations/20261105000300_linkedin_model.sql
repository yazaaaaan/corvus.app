-- Which AI models Scout uses: one reads pasted Sales Navigator pages, one
-- writes the notes. Admins switch them on the Scout page. Start on Google's
-- free-tier models: Gemini 3.5 Flash-Lite reads, Gemini 3.6 Flash writes.
-- The app keeps the list of models; the database only checks the shape, so
-- new models need no migration.  Tags: LEADS SEC-AUTHZ SEC-INPUT
alter table public.linkedin_settings
  add column model text not null default 'gemini-3.6-flash' check (model ~ '^(gemini|claude)-[a-z0-9.-]{1,40}$'),
  add column read_model text not null default 'gemini-3.5-flash-lite' check (read_model ~ '^(gemini|claude)-[a-z0-9.-]{1,40}$');

create or replace function public.save_linkedin_models(p_organization_id uuid, p_model text, p_read_model text) returns public.linkedin_settings
language plpgsql security definer set search_path = '' as $$
declare s public.linkedin_settings;
begin
  perform app.require_admin(p_organization_id);
  if p_model is null or p_model !~ '^(gemini|claude)-[a-z0-9.-]{1,40}$'
     or p_read_model is null or p_read_model !~ '^(gemini|claude)-[a-z0-9.-]{1,40}$' then
    perform app.fail('OT422', 'unknown model');
  end if;
  insert into public.linkedin_settings (organization_id, model, read_model, updated_by)
  values (p_organization_id, p_model, p_read_model, auth.uid())
  on conflict (organization_id) do update set model = excluded.model, read_model = excluded.read_model,
    updated_by = excluded.updated_by, updated_at = now()
  returning * into s;
  perform app.audit(p_organization_id, 'linkedin_models.updated', 'linkedin_settings', null,
                    jsonb_build_object('model', p_model, 'read_model', p_read_model));
  return s;
end $$;
revoke execute on function public.save_linkedin_models(uuid, text, text) from public, anon, authenticated;
grant execute on function public.save_linkedin_models(uuid, text, text) to authenticated;
