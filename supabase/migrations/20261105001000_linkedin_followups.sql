-- Scout follow-ups and second tries.
--
--   first DM (day 0) ─▶ no reply by day 3 ─▶ follow-up 1 ─▶ day 7 ─▶ follow-up 2 ─▶ day 14 ─▶ follow-up 3
--   follow-up 3 sent ─▶ no_reply (15-day break) ─▶ second try from a DIFFERENT sending ID
--   (back to "new": blank request, accept, first DM, follow-ups …). One second try per person.
--
-- Follow-ups only while they have never replied in the current try. A reply at
-- any point stops them. Each follow-up counts as a follow-up in Outreach.
-- Days count from the first DM of the try. The app shows the same schedule.
-- Tags: LEADS SEC-AUTHZ SEC-INPUT

alter table public.linkedin_leads drop constraint linkedin_leads_status_check;
alter table public.linkedin_leads add constraint linkedin_leads_status_check
  check (status in ('new', 'requested', 'accepted', 'messaged', 'replied', 'interested', 'no_reply', 'skipped'));
alter table public.linkedin_leads
  add column attempt int not null default 1 check (attempt between 1 and 2),
  add column first_dm_at timestamptz,
  add column followups_sent int not null default 0 check (followups_sent between 0 and 3),
  add column replied_this_attempt boolean not null default false,
  add column cooldown_until timestamptz,
  add column tried_ids uuid[] not null default '{}';

alter table public.linkedin_messages
  add column attempt int not null default 1,
  add column kind text not null default 'message' check (kind in ('first_dm', 'followup', 'message', 'reply'));
update public.linkedin_messages set kind = 'reply' where direction = 'in';
update public.linkedin_messages m set kind = 'first_dm'
 where m.direction = 'out' and m.created_at = (select min(x.created_at) from public.linkedin_messages x where x.lead_id = m.lead_id and x.direction = 'out');
update public.linkedin_leads l set
  first_dm_at = (select min(m.created_at) from public.linkedin_messages m where m.lead_id = l.id and m.direction = 'out'),
  replied_this_attempt = l.first_reply_at is not null;

-- ------------------------------------------------------------ helpers ------
-- Days after the first DM when follow-up 1, 2 and 3 are due.
create or replace function app.linkedin_followup_due(r public.linkedin_leads) returns boolean
language sql stable set search_path = '' as $$
  select r.status = 'messaged' and not r.replied_this_attempt and r.first_dm_at is not null and r.followups_sent < 3
     and now() >= r.first_dm_at + ((array[3, 7, 14])[r.followups_sent + 1] * interval '1 day')
$$;

create or replace function app.linkedin_bump_followups(p_lead public.linkedin_leads, p_at timestamptz, p_delta int) returns void
language plpgsql security definer set search_path = '' as $$
declare v_day date;
begin
  if p_lead.outreach_id is null or p_delta = 0 then return; end if;
  select (coalesce(p_at, now()) at time zone o.timezone)::date into v_day from public.organizations o where o.id = p_lead.organization_id;
  insert into public.outreach_logs (organization_id, outreach_id, log_date, followups, logged_by)
  values (p_lead.organization_id, p_lead.outreach_id, v_day, greatest(p_delta, 0), auth.uid())
  on conflict (outreach_id, log_date) do update set
    followups = least(greatest(public.outreach_logs.followups + p_delta, 0), 1000), updated_at = now();
end $$;

-- ------------------------------------------------------------ drafts -------
create or replace function public.save_linkedin_draft(p_id uuid, p_draft text, p_source text) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads;
begin
  r := app.linkedin_lead_for_update(p_id);
  if not (r.status in ('accepted', 'replied', 'interested') or app.linkedin_followup_due(r)) then
    perform app.fail('OT409', 'no DM is due for this person');
  end if;
  if p_source is null or p_source not in ('claude', 'manual') then perform app.fail('OT422', 'unknown source'); end if;
  update public.linkedin_leads set draft = app.require_text(p_draft, 'message', 2000), draft_source = p_source, updated_at = now()
   where id = r.id returning * into r;
  return r;
end $$;

-- ------------------------------------------------------------- sending -----
create or replace function public.send_linkedin_message(p_id uuid, p_body text) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v_body text; v_kind text;
begin
  r := app.linkedin_lead_for_update(p_id);
  v_body := app.require_text(p_body, 'message', 4000);
  if r.status in ('accepted', 'replied', 'interested') then
    v_kind := case when r.status = 'accepted' then 'first_dm' else 'message' end;
    insert into public.linkedin_messages (organization_id, lead_id, direction, body, created_by, attempt, kind)
    values (r.organization_id, r.id, 'out', v_body, auth.uid(), r.attempt, v_kind);
    update public.linkedin_leads set status = 'messaged', prev_status = r.status, draft = '', draft_source = null,
      first_dm_at = coalesce(first_dm_at, now()), last_message_at = now(), updated_at = now()
     where id = r.id returning * into r;
    perform app.linkedin_bump(r, now(), 0, 0, 1, 0, 0);
  elsif app.linkedin_followup_due(r) then
    insert into public.linkedin_messages (organization_id, lead_id, direction, body, created_by, attempt, kind)
    values (r.organization_id, r.id, 'out', v_body, auth.uid(), r.attempt, 'followup');
    update public.linkedin_leads set
      followups_sent = followups_sent + 1, draft = '', draft_source = null, last_message_at = now(), prev_status = 'messaged',
      -- After the third follow-up: a 15-day break.
      status = case when followups_sent + 1 >= 3 then 'no_reply' else 'messaged' end,
      cooldown_until = case when followups_sent + 1 >= 3 then now() + interval '15 days' end,
      updated_at = now()
     where id = r.id returning * into r;
    perform app.linkedin_bump_followups(r, now(), 1);
  else
    perform app.fail('OT409', 'no DM is due for this person');
  end if;
  perform app.audit(r.organization_id, 'linkedin_lead.dm_sent', 'linkedin_lead', r.id, jsonb_build_object('kind', coalesce(v_kind, 'followup')));
  return r;
end $$;

-- Undo the last DM or follow-up recorded by mistake: it becomes the draft again.
create or replace function public.unsend_linkedin_message(p_id uuid) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; m public.linkedin_messages;
begin
  r := app.linkedin_lead_for_update(p_id);
  select * into m from public.linkedin_messages where lead_id = r.id order by created_at desc, id desc limit 1;
  if r.status not in ('messaged', 'no_reply') or m.id is null or m.direction <> 'out' or m.attempt <> r.attempt then
    perform app.fail('OT409', 'nothing to undo');
  end if;
  delete from public.linkedin_messages where id = m.id;
  if m.kind = 'followup' then
    update public.linkedin_leads set status = 'messaged', followups_sent = greatest(followups_sent - 1, 0), cooldown_until = null,
      draft = m.body, draft_source = 'manual',
      last_message_at = (select max(created_at) from public.linkedin_messages where lead_id = r.id and direction = 'out'), updated_at = now()
     where id = r.id returning * into r;
    perform app.linkedin_bump_followups(r, m.created_at, -1);
  else
    update public.linkedin_leads set status = coalesce(prev_status, 'accepted'), prev_status = null, draft = m.body, draft_source = 'manual',
      first_dm_at = case when m.kind = 'first_dm' then null else first_dm_at end,
      last_message_at = (select max(created_at) from public.linkedin_messages where lead_id = r.id and direction = 'out'), updated_at = now()
     where id = r.id returning * into r;
    perform app.linkedin_bump(r, m.created_at, 0, 0, -1, 0, 0);
  end if;
  return r;
end $$;

-- Their reply (also during follow-ups or the break): stops follow-ups.
create or replace function public.add_linkedin_reply(p_id uuid, p_body text, p_verdict text, p_reason text, p_draft text)
returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v_first boolean; v_newly_interested boolean;
begin
  r := app.linkedin_lead_for_update(p_id);
  if r.status not in ('messaged', 'replied', 'interested', 'no_reply') then perform app.fail('OT409', 'send them a DM first'); end if;
  if p_verdict is null or p_verdict not in ('qualified', 'maybe', 'not_qualified') then perform app.fail('OT422', 'unknown verdict'); end if;
  insert into public.linkedin_messages (organization_id, lead_id, direction, body, created_by, attempt, kind)
  values (r.organization_id, r.id, 'in', app.require_text(p_body, 'their reply', 4000), auth.uid(), r.attempt, 'reply');
  v_first := not r.replied_this_attempt;
  v_newly_interested := p_verdict = 'qualified' and r.interested_at is null;
  update public.linkedin_leads set
    status = case when p_verdict = 'qualified' then 'interested' when r.status = 'interested' and p_verdict = 'maybe' then 'interested' else 'replied' end,
    reply_verdict = p_verdict, reply_reason = app.clean(p_reason, 300),
    draft = app.clean(p_draft, 2000), draft_source = case when coalesce(btrim(p_draft), '') <> '' then 'claude' end,
    first_reply_at = coalesce(first_reply_at, now()), replied_this_attempt = true, cooldown_until = null,
    interested_at = case when p_verdict = 'qualified' then coalesce(interested_at, now()) else interested_at end,
    updated_at = now()
   where id = r.id returning * into r;
  perform app.linkedin_bump(r, now(), 0, 0, 0, v_first::int, v_newly_interested::int);
  perform app.audit(r.organization_id, 'linkedin_lead.reply', 'linkedin_lead', r.id, jsonb_build_object('verdict', p_verdict));
  return r;
end $$;

-- ------------------------------------------------------------ second try ---
-- After the break, start again from a different sending ID (one second try).
create or replace function public.retry_linkedin_lead(p_id uuid, p_outreach_id uuid) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads;
begin
  r := app.linkedin_lead_for_update(p_id);
  if r.status <> 'no_reply' or r.attempt >= 2 then perform app.fail('OT409', 'only people with no reply after their first try can be tried again'); end if;
  if r.cooldown_until is not null and r.cooldown_until > now() then perform app.fail('OT409', 'still in the 15-day break'); end if;
  if p_outreach_id is null or not exists (
    select 1 from public.outreach_ids i where i.id = p_outreach_id and i.organization_id = r.organization_id) then
    perform app.fail('OT422', 'pick a sending ID');
  end if;
  if p_outreach_id = r.outreach_id or p_outreach_id = any (r.tried_ids) then
    perform app.fail('OT422', 'pick a different ID from the one that already tried');
  end if;
  update public.linkedin_leads set
    tried_ids = case when outreach_id is null then tried_ids else tried_ids || outreach_id end,
    outreach_id = p_outreach_id, attempt = attempt + 1, status = 'new', prev_status = null,
    requested_at = null, requested_by = null, accepted_at = null, first_dm_at = null, last_message_at = null,
    followups_sent = 0, replied_this_attempt = false, cooldown_until = null,
    draft = '', draft_source = null, reply_verdict = null, reply_reason = '', updated_at = now()
   where id = r.id returning * into r;
  perform app.audit(r.organization_id, 'linkedin_lead.retry', 'linkedin_lead', r.id);
  return r;
end $$;

-- Moving to an ID never goes back to one that already tried this person.
create or replace function public.set_linkedin_sender(p_id uuid, p_outreach_id uuid) returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads;
begin
  r := app.linkedin_lead_for_update(p_id);
  if not (r.status = 'new' or (r.status = 'skipped' and coalesce(r.prev_status, 'new') = 'new')) then
    perform app.fail('OT409', 'the request was already sent from its ID');
  end if;
  if p_outreach_id is not null and not exists (
    select 1 from public.outreach_ids i where i.id = p_outreach_id and i.organization_id = r.organization_id) then
    perform app.fail('OT422', 'unknown sending ID');
  end if;
  if p_outreach_id = any (r.tried_ids) then perform app.fail('OT422', 'that ID already tried this person'); end if;
  update public.linkedin_leads set outreach_id = p_outreach_id, updated_at = now() where id = r.id returning * into r;
  return r;
end $$;

revoke execute on function
  app.linkedin_followup_due(public.linkedin_leads), app.linkedin_bump_followups(public.linkedin_leads, timestamptz, int),
  public.retry_linkedin_lead(uuid, uuid)
from public, anon, authenticated;
grant execute on function public.retry_linkedin_lead(uuid, uuid) to authenticated;
