-- LinkedIn outreach (phase 1: copy and paste). A person adds a prospect from
-- LinkedIn (profile link, buying signal, About text, recent posts), Claude
-- drafts a short connection note, an admin approves it, and a person sends it
-- by hand on LinkedIn. Nothing here talks to LinkedIn.
--
--   new ──draft──▶ draft ──approve (admin)──▶ approved ──mark sent──▶ sent ──▶ replied / interested
--   (new, draft, approved) ──skip──▶ skipped ──restore──▶ new / draft
--
-- Marking sent / replied / interested also adds to that day's numbers for the
-- sending ID in the Outreach tracker (undo takes it back off).
-- Admins and reviewers read and work the list (like the rest of Leads);
-- only admins approve, delete and set the pitch. Writes only through the
-- functions below.  Tags: LEADS SEC-AUTHZ SEC-INPUT SEC-RLS

create table public.linkedin_leads (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  name             text not null check (char_length(name) between 1 and 120),
  profile_url      text not null check (profile_url ~ '^https://([a-z0-9-]+\.)?linkedin\.com/[^\s]+$' and char_length(profile_url) <= 500),
  company          text not null default '' check (char_length(company) <= 200),
  headline         text not null default '' check (char_length(headline) <= 300),
  about            text not null default '' check (char_length(about) <= 3000),
  recent_posts     text not null default '' check (char_length(recent_posts) <= 6000),
  buying_signal    text not null check (char_length(buying_signal) between 1 and 300),
  outreach_id      uuid references public.outreach_ids (id) on delete set null,
  notes            text not null default '' check (char_length(notes) <= 1000),
  message          text not null default '' check (char_length(message) <= 300),
  message_source   text check (message_source in ('claude', 'manual')),
  status           text not null default 'new' check (status in ('new', 'draft', 'approved', 'sent', 'replied', 'interested', 'skipped')),
  approved_by      uuid references public.profiles (user_id),
  approved_at      timestamptz,
  sent_by          uuid references public.profiles (user_id),
  sent_at          timestamptz,
  replied_at       timestamptz,
  created_by       uuid not null references public.profiles (user_id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, profile_url)
);
create index linkedin_leads_status_idx on public.linkedin_leads (organization_id, status, created_at desc);

-- What we offer, in a sentence or two; Claude uses it in every draft.
create table public.linkedin_settings (
  organization_id  uuid primary key references public.organizations (id) on delete restrict,
  pitch            text not null default '' check (char_length(pitch) <= 1000),
  updated_by       uuid references public.profiles (user_id),
  updated_at       timestamptz not null default now()
);

alter table public.linkedin_leads enable row level security;
alter table public.linkedin_settings enable row level security;
revoke all on public.linkedin_leads, public.linkedin_settings from public, anon, authenticated;
grant select on public.linkedin_leads, public.linkedin_settings to authenticated;
create policy linkedin_leads_read on public.linkedin_leads for select to authenticated using (app.can_review(organization_id));
create policy linkedin_settings_read on public.linkedin_settings for select to authenticated using (app.can_review(organization_id));

-- ---------------------------------------------------------------- helpers ---
-- One spelling per profile: https, lower case, no query, fragment or trailing slash.
create or replace function app.linkedin_url(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := lower(btrim(coalesce(p, '')));
begin
  v := regexp_replace(v, '^http://', 'https://');
  if v !~ '^https://' then v := 'https://' || v; end if;
  v := regexp_replace(v, '[?#].*$', '');
  v := regexp_replace(v, '/+$', '');
  if v !~ '^https://([a-z0-9-]+\.)?linkedin\.com/[^\s]+$' or char_length(v) > 500 then
    perform app.fail('OT422', 'paste the person''s LinkedIn profile link (linkedin.com/in/…)');
  end if;
  return v;
end $$;

-- A lead the caller may work on (admin or reviewer), locked. Unknown and
-- not-allowed look the same.
create or replace function app.linkedin_lead_for_update(p_id uuid) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads;
begin
  perform app.require_uid();
  select * into r from public.linkedin_leads where id = p_id for update;
  if not found or not app.can_review(r.organization_id) then perform app.fail('OT404', 'prospect not found'); end if;
  return r;
end $$;

-- Add (or take back) one from a day's tracker numbers for the sending ID.
create or replace function app.linkedin_bump_log(p_lead public.linkedin_leads, p_day date, p_sent int, p_replies int, p_positive int)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_lead.outreach_id is null or (p_sent = 0 and p_replies = 0 and p_positive = 0) then return; end if;
  insert into public.outreach_logs (organization_id, outreach_id, log_date, sent, replies, positive, logged_by)
  values (p_lead.organization_id, p_lead.outreach_id, p_day, greatest(p_sent, 0), greatest(p_replies, 0),
          least(greatest(p_positive, 0), greatest(p_replies, 0)), auth.uid())
  on conflict (outreach_id, log_date) do update set
    sent = least(greatest(public.outreach_logs.sent + p_sent, 0), 1000),
    replies = least(greatest(public.outreach_logs.replies + p_replies, 0), 1000),
    positive = least(greatest(public.outreach_logs.positive + p_positive, 0), greatest(public.outreach_logs.replies + p_replies, 0), 1000),
    updated_at = now();
end $$;

-- ---------------------------------------------------------------- writes ----
-- Add (p_id null) or edit a prospect's details. Never touches the message.
create or replace function public.save_linkedin_lead(
  p_organization_id uuid, p_id uuid, p_name text, p_profile_url text, p_company text, p_headline text,
  p_about text, p_recent_posts text, p_buying_signal text, p_outreach_id uuid, p_notes text
) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v_url text;
begin
  perform app.require_member(p_organization_id);
  if not app.can_review(p_organization_id) then perform app.fail('OT403', 'admins and reviewers only'); end if;
  v_url := app.linkedin_url(p_profile_url);
  if p_outreach_id is not null and not exists (
    select 1 from public.outreach_ids i where i.id = p_outreach_id and i.organization_id = p_organization_id) then
    perform app.fail('OT422', 'unknown sending ID');
  end if;
  if exists (select 1 from public.linkedin_leads l where l.organization_id = p_organization_id and l.profile_url = v_url
             and (p_id is null or l.id <> p_id)) then
    perform app.fail('OT409', 'this person is already on the list');
  end if;

  if p_id is null then
    insert into public.linkedin_leads (organization_id, name, profile_url, company, headline, about, recent_posts,
                                       buying_signal, outreach_id, notes, created_by)
    values (p_organization_id, app.require_text(p_name, 'name', 120), v_url, app.clean(p_company, 200), app.clean(p_headline, 300),
            app.clean(p_about, 3000), app.clean(p_recent_posts, 6000), app.require_text(p_buying_signal, 'buying signal', 300),
            p_outreach_id, app.clean(p_notes, 1000), auth.uid())
    returning * into r;
    perform app.audit(p_organization_id, 'linkedin_lead.added', 'linkedin_lead', r.id);
  else
    r := app.linkedin_lead_for_update(p_id);
    if r.organization_id <> p_organization_id then perform app.fail('OT404', 'prospect not found'); end if;
    update public.linkedin_leads set
      name = app.require_text(p_name, 'name', 120), profile_url = v_url, company = app.clean(p_company, 200),
      headline = app.clean(p_headline, 300), about = app.clean(p_about, 3000), recent_posts = app.clean(p_recent_posts, 6000),
      buying_signal = app.require_text(p_buying_signal, 'buying signal', 300),
      -- The sending ID is fixed once sent, so the tracker numbers stay with the right ID.
      outreach_id = case when status in ('sent', 'replied', 'interested') then outreach_id else p_outreach_id end,
      notes = app.clean(p_notes, 1000), updated_at = now()
     where id = r.id returning * into r;
    perform app.audit(p_organization_id, 'linkedin_lead.updated', 'linkedin_lead', r.id);
  end if;
  return r;
end $$;

-- Save a message (from Claude or typed). It waits for approval, unless an
-- admin saves it with p_approve. Only before it is sent.
create or replace function public.save_linkedin_message(p_id uuid, p_message text, p_source text, p_approve boolean)
returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v_msg text; v_approve boolean := coalesce(p_approve, false);
begin
  r := app.linkedin_lead_for_update(p_id);
  if r.status not in ('new', 'draft', 'approved') then perform app.fail('OT409', 'this message was already sent'); end if;
  if p_source is null or p_source not in ('claude', 'manual') then perform app.fail('OT422', 'unknown source'); end if;
  if v_approve and not app.is_admin(r.organization_id) then perform app.fail('OT403', 'only admins approve'); end if;
  -- One line: LinkedIn notes are short and line breaks don't help.
  v_msg := btrim(regexp_replace(coalesce(p_message, ''), '\s+', ' ', 'g'));
  if v_msg = '' then perform app.fail('OT422', 'the message is empty'); end if;
  if char_length(v_msg) > 300 then perform app.fail('OT422', 'LinkedIn notes fit 300 characters; this one has ' || char_length(v_msg)); end if;
  update public.linkedin_leads set
    message = v_msg, message_source = p_source,
    status = case when v_approve then 'approved' else 'draft' end,
    approved_by = case when v_approve then auth.uid() end, approved_at = case when v_approve then now() end,
    updated_at = now()
   where id = r.id returning * into r;
  perform app.audit(r.organization_id, case when v_approve then 'linkedin_lead.approved' else 'linkedin_lead.drafted' end,
                    'linkedin_lead', r.id, jsonb_build_object('source', p_source));
  return r;
end $$;

-- Move a prospect along (see the diagram at the top). 'restore' brings a
-- skipped one back.
create or replace function public.set_linkedin_status(p_id uuid, p_status text) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v_from text; v_to text := p_status; v_today date;
  -- Tracker weight of each status: sent / replied / interested.
  s_from int; s_to int; rp_from int; rp_to int; p_from int; p_to int;
begin
  r := app.linkedin_lead_for_update(p_id);
  v_from := r.status;
  v_today := app.org_today(r.organization_id);
  if v_to = 'restore' then
    if v_from <> 'skipped' then perform app.fail('OT409', 'only skipped prospects can be restored'); end if;
    v_to := case when r.message <> '' then 'draft' else 'new' end;
  elsif v_to is null or v_to not in ('approved', 'sent', 'replied', 'interested', 'skipped') then
    perform app.fail('OT422', 'unknown status');
  elsif v_to = v_from then
    return r;
  elsif not (
       (v_from = 'draft' and v_to = 'approved')
    or (v_from = 'approved' and v_to = 'sent')
    or (v_from = 'sent' and v_to in ('approved', 'replied', 'interested'))
    or (v_from = 'replied' and v_to in ('sent', 'interested'))
    or (v_from = 'interested' and v_to in ('sent', 'replied'))
    or (v_from in ('new', 'draft', 'approved') and v_to = 'skipped')) then
    perform app.fail('OT409', 'can''t go from ' || v_from || ' to ' || v_to);
  end if;
  if v_to = 'approved' and v_from = 'draft' and not app.is_admin(r.organization_id) then
    perform app.fail('OT403', 'only admins approve');
  end if;

  s_from := (v_from in ('sent', 'replied', 'interested'))::int;  s_to := (v_to in ('sent', 'replied', 'interested'))::int;
  rp_from := (v_from in ('replied', 'interested'))::int;         rp_to := (v_to in ('replied', 'interested'))::int;
  p_from := (v_from = 'interested')::int;                        p_to := (v_to = 'interested')::int;
  -- Sends count on the day sent, replies on the day replied (also when undone later).
  if s_to <> s_from then
    perform app.linkedin_bump_log(r, case when s_to > s_from then v_today else (r.sent_at at time zone
      (select o.timezone from public.organizations o where o.id = r.organization_id))::date end, s_to - s_from, 0, 0);
  end if;
  if rp_to <> rp_from or p_to <> p_from then
    perform app.linkedin_bump_log(r, case when rp_to > rp_from or r.replied_at is null then v_today else (r.replied_at at time zone
      (select o.timezone from public.organizations o where o.id = r.organization_id))::date end, 0, rp_to - rp_from, p_to - p_from);
  end if;

  update public.linkedin_leads set
    status = v_to,
    approved_by = case when v_from = 'draft' and v_to = 'approved' then auth.uid() else approved_by end,
    approved_at = case when v_from = 'draft' and v_to = 'approved' then now() else approved_at end,
    sent_by = case when s_to = 1 and s_from = 0 then auth.uid() when s_to = 0 then null else sent_by end,
    sent_at = case when s_to = 1 and s_from = 0 then now() when s_to = 0 then null else sent_at end,
    replied_at = case when rp_to = 1 and rp_from = 0 then now() when rp_to = 0 then null else replied_at end,
    updated_at = now()
   where id = r.id returning * into r;
  perform app.audit(r.organization_id, 'linkedin_lead.' || v_to, 'linkedin_lead', r.id, jsonb_build_object('from', v_from));
  return r;
end $$;

-- Admins: remove a prospect added by mistake (tracker numbers stay as they are).
create or replace function public.delete_linkedin_lead(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads;
begin
  r := app.linkedin_lead_for_update(p_id);
  perform app.require_admin(r.organization_id);
  delete from public.linkedin_leads where id = r.id;
  perform app.audit(r.organization_id, 'linkedin_lead.deleted', 'linkedin_lead', r.id);
end $$;

create or replace function public.save_linkedin_pitch(p_organization_id uuid, p_pitch text) returns public.linkedin_settings
language plpgsql security definer set search_path = '' as $$
declare s public.linkedin_settings;
begin
  perform app.require_admin(p_organization_id);
  insert into public.linkedin_settings (organization_id, pitch, updated_by)
  values (p_organization_id, app.clean(p_pitch, 1000), auth.uid())
  on conflict (organization_id) do update set pitch = excluded.pitch, updated_by = excluded.updated_by, updated_at = now()
  returning * into s;
  perform app.audit(p_organization_id, 'linkedin_pitch.updated', 'linkedin_settings', null);
  return s;
end $$;

revoke execute on function
  app.linkedin_url(text), app.linkedin_lead_for_update(uuid), app.linkedin_bump_log(public.linkedin_leads, date, int, int, int),
  public.save_linkedin_lead(uuid, uuid, text, text, text, text, text, text, text, uuid, text),
  public.save_linkedin_message(uuid, text, text, boolean), public.set_linkedin_status(uuid, text),
  public.delete_linkedin_lead(uuid), public.save_linkedin_pitch(uuid, text)
from public, anon, authenticated;
grant execute on function
  public.save_linkedin_lead(uuid, uuid, text, text, text, text, text, text, text, uuid, text),
  public.save_linkedin_message(uuid, text, text, boolean), public.set_linkedin_status(uuid, text),
  public.delete_linkedin_lead(uuid), public.save_linkedin_pitch(uuid, text)
to authenticated;
