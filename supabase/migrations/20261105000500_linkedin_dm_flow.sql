-- Scout, DM flow. Connection requests go out blank; Scout writes the DMs.
--
--   new (to connect) ──request sent──▶ requested ──accepted──▶ accepted (first DM drafted)
--   accepted ──DM sent──▶ messaged ──their reply pasted──▶ replied / interested (next reply drafted)
--   replied / interested ──reply sent──▶ messaged ─▶ …   (new, requested, accepted) ──skip──▶ skipped
--
-- Every message both ways is kept in order in linkedin_messages. Whoever
-- sends (admin or reviewer) copies Scout's draft, may edit it, and records
-- what they actually sent; there is no approval step. The Outreach tracker
-- moves with it: requests (sent), accepted, messages (each DM we send),
-- replies (first reply per person) and positive (first time interested).
-- Undo takes a step back off on the day it was counted.
-- Tags: LEADS SEC-AUTHZ SEC-INPUT SEC-RLS

-- ------------------------------------------------------------- schema ------
alter table public.linkedin_leads drop constraint linkedin_leads_status_check;
alter table public.linkedin_leads drop constraint linkedin_leads_message_check;

-- Old note flow → new steps. Notes on connection requests are gone.
update public.linkedin_leads set status = case
    when status in ('new', 'draft', 'approved') then 'new'
    when status = 'sent' then 'requested'
    else status end;
update public.linkedin_leads set message = '', message_source = null where status in ('new', 'requested');

alter table public.linkedin_leads rename column sent_at to requested_at;
alter table public.linkedin_leads rename column sent_by to requested_by;
alter table public.linkedin_leads rename column replied_at to first_reply_at;
alter table public.linkedin_leads rename column message to draft;
alter table public.linkedin_leads rename column message_source to draft_source;
alter table public.linkedin_leads
  drop column approved_by, drop column approved_at,
  drop column their_reply, drop column reply_draft, drop column reply_judged_at,
  add column accepted_at timestamptz,
  add column last_message_at timestamptz,
  add column interested_at timestamptz,
  add column prev_status text;
alter table public.linkedin_leads add constraint linkedin_leads_status_check
  check (status in ('new', 'requested', 'accepted', 'messaged', 'replied', 'interested', 'skipped'));
alter table public.linkedin_leads add constraint linkedin_leads_draft_check check (char_length(draft) <= 2000);

-- The conversation, in order. 'out' = we sent it; 'in' = they wrote it.
create table public.linkedin_messages (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  lead_id          uuid not null references public.linkedin_leads (id) on delete cascade,
  direction        text not null check (direction in ('out', 'in')),
  body             text not null check (char_length(body) between 1 and 4000),
  created_by       uuid not null references public.profiles (user_id),
  created_at       timestamptz not null default now()
);
create index linkedin_messages_lead_idx on public.linkedin_messages (lead_id, created_at);
alter table public.linkedin_messages enable row level security;
revoke all on public.linkedin_messages from public, anon, authenticated;
grant select on public.linkedin_messages to authenticated;
create policy linkedin_messages_read on public.linkedin_messages for select to authenticated using (app.can_review(organization_id));

-- The sending ID is fixed once the request is sent, so tracker numbers stay with it.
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
      outreach_id = case when status = 'new' or (status = 'skipped' and coalesce(prev_status, 'new') = 'new') then p_outreach_id else outreach_id end,
      notes = app.clean(p_notes, 1000), updated_at = now()
     where id = r.id returning * into r;
    perform app.audit(p_organization_id, 'linkedin_lead.updated', 'linkedin_lead', r.id);
  end if;
  return r;
end $$;

-- Old functions from the note flow.
drop function if exists public.save_linkedin_message(uuid, text, text, boolean);
drop function if exists public.save_linkedin_reply(uuid, text, text, text, text);
drop function if exists public.set_linkedin_status(uuid, text);
drop function if exists app.linkedin_bump_log(public.linkedin_leads, date, int, int, int);

-- ------------------------------------------------------------ helpers ------
-- Add (or take back) counts on one day for the lead's sending ID.
create or replace function app.linkedin_bump(p_lead public.linkedin_leads, p_at timestamptz,
  p_sent int, p_accepted int, p_messages int, p_replies int, p_positive int)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_day date;
begin
  if p_lead.outreach_id is null or (p_sent = 0 and p_accepted = 0 and p_messages = 0 and p_replies = 0 and p_positive = 0) then return; end if;
  select (coalesce(p_at, now()) at time zone o.timezone)::date into v_day from public.organizations o where o.id = p_lead.organization_id;
  insert into public.outreach_logs (organization_id, outreach_id, log_date, sent, accepted, messages, replies, positive, logged_by)
  values (p_lead.organization_id, p_lead.outreach_id, v_day, greatest(p_sent, 0), greatest(p_accepted, 0), greatest(p_messages, 0),
          greatest(p_replies, 0), least(greatest(p_positive, 0), greatest(p_replies, 0)), auth.uid())
  on conflict (outreach_id, log_date) do update set
    sent = least(greatest(public.outreach_logs.sent + p_sent, 0), 1000),
    accepted = least(greatest(public.outreach_logs.accepted + p_accepted, 0), 1000),
    messages = least(greatest(public.outreach_logs.messages + p_messages, 0), 1000),
    replies = least(greatest(public.outreach_logs.replies + p_replies, 0), 1000),
    positive = least(greatest(public.outreach_logs.positive + p_positive, 0), greatest(public.outreach_logs.replies + p_replies, 0), 1000),
    updated_at = now();
end $$;

-- ------------------------------------------------------------- steps -------
-- request (new→requested), unrequest (requested→new), accept (requested→accepted),
-- unaccept (accepted→requested), interested / not_interested (replied↔interested),
-- skip (new|requested|accepted→skipped), restore (skipped→where it was).
create or replace function public.set_linkedin_step(p_id uuid, p_step text) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v_from text;
begin
  r := app.linkedin_lead_for_update(p_id);
  v_from := r.status;
  if p_step = 'request' and v_from = 'new' then
    update public.linkedin_leads set status = 'requested', requested_at = now(), requested_by = auth.uid(), updated_at = now() where id = r.id returning * into r;
    perform app.linkedin_bump(r, r.requested_at, 1, 0, 0, 0, 0);
  elsif p_step = 'unrequest' and v_from = 'requested' then
    perform app.linkedin_bump(r, r.requested_at, -1, 0, 0, 0, 0);
    update public.linkedin_leads set status = 'new', requested_at = null, requested_by = null, updated_at = now() where id = r.id returning * into r;
  elsif p_step = 'accept' and v_from = 'requested' then
    update public.linkedin_leads set status = 'accepted', accepted_at = now(), updated_at = now() where id = r.id returning * into r;
    perform app.linkedin_bump(r, r.accepted_at, 0, 1, 0, 0, 0);
  elsif p_step = 'unaccept' and v_from = 'accepted' then
    perform app.linkedin_bump(r, r.accepted_at, 0, -1, 0, 0, 0);
    update public.linkedin_leads set status = 'requested', accepted_at = null, draft = '', draft_source = null, updated_at = now() where id = r.id returning * into r;
  elsif p_step = 'interested' and v_from = 'replied' then
    -- Positive counts once per person, the first time they're interested.
    if r.interested_at is null then perform app.linkedin_bump(r, now(), 0, 0, 0, 0, 1); end if;
    update public.linkedin_leads set status = 'interested', interested_at = coalesce(interested_at, now()), updated_at = now() where id = r.id returning * into r;
  elsif p_step = 'not_interested' and v_from = 'interested' then
    update public.linkedin_leads set status = 'replied', updated_at = now() where id = r.id returning * into r;
  elsif p_step = 'skip' and v_from in ('new', 'requested', 'accepted') then
    update public.linkedin_leads set status = 'skipped', prev_status = v_from, updated_at = now() where id = r.id returning * into r;
  elsif p_step = 'restore' and v_from = 'skipped' then
    update public.linkedin_leads set status = coalesce(prev_status, 'new'), prev_status = null, updated_at = now() where id = r.id returning * into r;
  elsif p_step is null or p_step not in ('request', 'unrequest', 'accept', 'unaccept', 'interested', 'not_interested', 'skip', 'restore') then
    perform app.fail('OT422', 'unknown step');
  else
    perform app.fail('OT409', 'can''t ' || p_step || ' from ' || v_from);
  end if;
  perform app.audit(r.organization_id, 'linkedin_lead.' || p_step, 'linkedin_lead', r.id, jsonb_build_object('from', v_from));
  return r;
end $$;

-- Scout's (or a person's) draft for the next DM. Only when a DM is due.
create or replace function public.save_linkedin_draft(p_id uuid, p_draft text, p_source text) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads;
begin
  r := app.linkedin_lead_for_update(p_id);
  if r.status not in ('accepted', 'replied', 'interested') then perform app.fail('OT409', 'no DM is due for this person'); end if;
  if p_source is null or p_source not in ('claude', 'manual') then perform app.fail('OT422', 'unknown source'); end if;
  update public.linkedin_leads set draft = app.require_text(p_draft, 'message', 2000), draft_source = p_source, updated_at = now()
   where id = r.id returning * into r;
  return r;
end $$;

-- Record a DM we sent (the text actually sent, after any edits). Counts one message.
create or replace function public.send_linkedin_message(p_id uuid, p_body text) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v_body text;
begin
  r := app.linkedin_lead_for_update(p_id);
  if r.status not in ('accepted', 'replied', 'interested') then perform app.fail('OT409', 'no DM is due for this person'); end if;
  v_body := app.require_text(p_body, 'message', 4000);
  insert into public.linkedin_messages (organization_id, lead_id, direction, body, created_by)
  values (r.organization_id, r.id, 'out', v_body, auth.uid());
  update public.linkedin_leads set status = 'messaged', prev_status = r.status, draft = '', draft_source = null,
    last_message_at = now(), updated_at = now()
   where id = r.id returning * into r;
  perform app.linkedin_bump(r, now(), 0, 0, 1, 0, 0);
  perform app.audit(r.organization_id, 'linkedin_lead.dm_sent', 'linkedin_lead', r.id);
  return r;
end $$;

-- Undo the last DM we recorded (sent by mistake): it becomes the draft again.
create or replace function public.unsend_linkedin_message(p_id uuid) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; m public.linkedin_messages;
begin
  r := app.linkedin_lead_for_update(p_id);
  select * into m from public.linkedin_messages where lead_id = r.id order by created_at desc, id desc limit 1;
  if r.status <> 'messaged' or m.id is null or m.direction <> 'out' then perform app.fail('OT409', 'nothing to undo'); end if;
  delete from public.linkedin_messages where id = m.id;
  update public.linkedin_leads set status = coalesce(prev_status, 'accepted'), prev_status = null, draft = m.body, draft_source = 'manual',
    last_message_at = (select max(created_at) from public.linkedin_messages where lead_id = r.id and direction = 'out'), updated_at = now()
   where id = r.id returning * into r;
  perform app.linkedin_bump(r, m.created_at, 0, 0, -1, 0, 0);
  return r;
end $$;

-- Their reply (pasted), the verdict and Scout's drafted answer, together.
-- First reply counts a reply; first time interested counts a positive.
create or replace function public.add_linkedin_reply(p_id uuid, p_body text, p_verdict text, p_reason text, p_draft text)
returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v_first boolean; v_newly_interested boolean;
begin
  r := app.linkedin_lead_for_update(p_id);
  if r.status not in ('messaged', 'replied', 'interested') then perform app.fail('OT409', 'send them a DM first'); end if;
  if p_verdict is null or p_verdict not in ('qualified', 'maybe', 'not_qualified') then perform app.fail('OT422', 'unknown verdict'); end if;
  insert into public.linkedin_messages (organization_id, lead_id, direction, body, created_by)
  values (r.organization_id, r.id, 'in', app.require_text(p_body, 'their reply', 4000), auth.uid());
  v_first := r.first_reply_at is null;
  v_newly_interested := p_verdict = 'qualified' and r.interested_at is null;
  update public.linkedin_leads set
    status = case when p_verdict = 'qualified' then 'interested' when r.status = 'interested' and p_verdict = 'maybe' then 'interested' else 'replied' end,
    reply_verdict = p_verdict, reply_reason = app.clean(p_reason, 300),
    draft = app.clean(p_draft, 2000), draft_source = case when coalesce(btrim(p_draft), '') <> '' then 'claude' end,
    first_reply_at = coalesce(first_reply_at, now()),
    interested_at = case when p_verdict = 'qualified' then coalesce(interested_at, now()) else interested_at end,
    updated_at = now()
   where id = r.id returning * into r;
  perform app.linkedin_bump(r, now(), 0, 0, 0, v_first::int, v_newly_interested::int);
  perform app.audit(r.organization_id, 'linkedin_lead.reply', 'linkedin_lead', r.id, jsonb_build_object('verdict', p_verdict));
  return r;
end $$;

revoke execute on function
  app.linkedin_bump(public.linkedin_leads, timestamptz, int, int, int, int, int),
  public.set_linkedin_step(uuid, text), public.save_linkedin_draft(uuid, text, text),
  public.send_linkedin_message(uuid, text), public.unsend_linkedin_message(uuid),
  public.add_linkedin_reply(uuid, text, text, text, text)
from public, anon, authenticated;
grant execute on function
  public.set_linkedin_step(uuid, text), public.save_linkedin_draft(uuid, text, text),
  public.send_linkedin_message(uuid, text), public.unsend_linkedin_message(uuid),
  public.add_linkedin_reply(uuid, text, text, text, text)
to authenticated;
