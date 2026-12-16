-- Scout "Qualified replies": a person pastes a prospect's LinkedIn reply,
-- Gemini 3.8 Flash judges it (qualified / maybe / not qualified) and drafts an
-- answer that the person edits, copies and sends by hand. Saving moves the
-- prospect to Interested (qualified) or Replied, which also updates the
-- Outreach numbers like the buttons do.
-- Scout now runs a fixed stack (3.5 Flash-Lite reads, 3.6 Flash writes,
-- 3.8 Flash replies), so the model switch from 20261105000300 goes.
-- Tags: LEADS SEC-AUTHZ SEC-INPUT
alter table public.linkedin_leads
  add column their_reply   text not null default '' check (char_length(their_reply) <= 4000),
  add column reply_verdict text check (reply_verdict in ('qualified', 'maybe', 'not_qualified')),
  add column reply_reason  text not null default '' check (char_length(reply_reason) <= 300),
  add column reply_draft   text not null default '' check (char_length(reply_draft) <= 1000),
  add column reply_judged_at timestamptz;

drop function if exists public.save_linkedin_models(uuid, text, text);
alter table public.linkedin_settings drop column if exists model, drop column if exists read_model;

create or replace function public.save_linkedin_reply(p_id uuid, p_reply text, p_verdict text, p_reason text, p_draft text)
returns public.linkedin_leads
language plpgsql security definer set search_path = '' as $$
declare r public.linkedin_leads; v_to text;
begin
  r := app.linkedin_lead_for_update(p_id);
  if r.status not in ('sent', 'replied', 'interested') then perform app.fail('OT409', 'mark the note as sent first'); end if;
  if p_verdict is null or p_verdict not in ('qualified', 'maybe', 'not_qualified') then perform app.fail('OT422', 'unknown verdict'); end if;
  update public.linkedin_leads set
    their_reply = app.require_text(p_reply, 'their reply', 4000),
    reply_verdict = p_verdict,
    reply_reason = app.clean(p_reason, 300),
    reply_draft = app.require_text(p_draft, 'answer', 1000),
    reply_judged_at = now(), updated_at = now()
   where id = r.id;
  -- Qualified → Interested; anything else → Replied (same tracker steps as the buttons).
  v_to := case when p_verdict = 'qualified' then 'interested' else 'replied' end;
  if r.status <> v_to then
    r := public.set_linkedin_status(r.id, v_to);
  else
    select * into r from public.linkedin_leads where id = p_id;
  end if;
  perform app.audit(r.organization_id, 'linkedin_lead.reply_judged', 'linkedin_lead', r.id, jsonb_build_object('verdict', p_verdict));
  return r;
end $$;
revoke execute on function public.save_linkedin_reply(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.save_linkedin_reply(uuid, text, text, text, text) to authenticated;
