-- Sales Navigator writes "Acme (+1)" when someone has more than one current
-- company. That suffix was copied into the company field and into the
-- "Find on LinkedIn" search. Strip it from saved prospects (new pastes are
-- cleaned in the app).  Tags: LEADS
update public.linkedin_leads
   set company = btrim(regexp_replace(company, '\s*\(\+\d+\)', '', 'g')), updated_at = now()
 where company ~ '\(\+\d+\)';
