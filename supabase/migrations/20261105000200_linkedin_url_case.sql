-- Sales Navigator lead links (linkedin.com/sales/lead/ACwAA…) are
-- case-sensitive, so lower-casing the whole link broke them. Keep the path's
-- case; only /in/ profile names (which LinkedIn ignores the case of) are
-- lower-cased so the same person is still matched once.  Tags: LEADS SEC-INPUT
create or replace function app.linkedin_url(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := btrim(coalesce(p, '')); m text[];
begin
  v := regexp_replace(v, '^http://', 'https://', 'i');
  if v !~* '^https://' then v := 'https://' || v; end if;
  v := regexp_replace(v, '[?#].*$', '');
  v := regexp_replace(v, '/+$', '');
  m := regexp_match(v, '^https://([^/]+)(/.*)?$', 'i');
  if m is null then perform app.fail('OT422', 'paste the person''s LinkedIn profile link (linkedin.com/in/…)'); end if;
  v := 'https://' || lower(m[1]) || case when lower(coalesce(m[2], '')) like '/in/%' then lower(m[2]) else coalesce(m[2], '') end;
  if v !~ '^https://([a-z0-9-]+\.)?linkedin\.com/[^\s]+$' or char_length(v) > 500 then
    perform app.fail('OT422', 'paste the person''s LinkedIn profile link (linkedin.com/in/…)');
  end if;
  return v;
end $$;
revoke execute on function app.linkedin_url(text) from public, anon, authenticated;
