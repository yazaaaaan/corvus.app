-- Scout: a prospect's normal profile link (linkedin.com/in/…), which opens in
-- any LinkedIn account. Sales Navigator links (/sales/lead/…) only open for a
-- Sales Navigator account, so senders use "Find on LinkedIn" (a people search
-- in their own account) and may save the /in/ link here once found; from then
-- on every button opens that profile directly. profile_url stays the Sales
-- Navigator link that identifies the person on the list.  Tags: LEADS SEC-INPUT SEC-AUTHZ
alter table public.linkedin_leads
  add column public_url text not null default ''
  check (public_url = '' or (public_url ~ '^https://([a-z0-9-]+\.)?linkedin\.com/in/[^\s]+$' and char_length(public_url) <= 500));

-- Prospects added with an /in/ link already have it.
update public.linkedin_leads set public_url = profile_url where profile_url ~ '^https://([a-z0-9-]+\.)?linkedin\.com/in/';

-- Admins and reviewers save (or clear, with '') the /in/ link.
create or replace function public.save_linkedin_public_url(p_id uuid, p_url text) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v text;
begin
  r := app.linkedin_lead_for_update(p_id);
  if coalesce(btrim(p_url), '') = '' then
    v := '';
  else
    v := app.linkedin_url(p_url);
    if v !~ '^https://([a-z0-9-]+\.)?linkedin\.com/in/' then
      perform app.fail('OT422', 'paste their normal profile link (linkedin.com/in/…), not a Sales Navigator link');
    end if;
  end if;
  update public.linkedin_leads set public_url = v, updated_at = now() where id = r.id returning * into r;
  return r;
end $$;
revoke execute on function public.save_linkedin_public_url(uuid, text) from public, anon, authenticated;
grant execute on function public.save_linkedin_public_url(uuid, text) to authenticated;
