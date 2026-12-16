-- Brain: the story bank. An interviewer (Claude) asks each person about their
-- work, wins, clients and opinions; answers are kept here and every post
-- draft can read them. Rows belong to one workspace and one person.
-- Members read their workspace's entries and write only their own.  Tags: BRAIN SEC-RLS
create table public.brain_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  topic text not null default 'story' check (topic in ('story', 'win', 'client', 'opinion', 'offer', 'voice', 'idea')),
  question text not null check (char_length(question) between 1 and 1000),
  answer text not null check (char_length(answer) between 1 and 8000),
  created_at timestamptz not null default now()
);
create index brain_entries_org_user on public.brain_entries (organization_id, user_id, created_at desc);

alter table public.brain_entries enable row level security;
revoke all on public.brain_entries from public, anon, authenticated;
grant select, insert, delete on public.brain_entries to authenticated;

create policy brain_read on public.brain_entries for select to authenticated
  using (app.is_member(organization_id));
create policy brain_write_own on public.brain_entries for insert to authenticated
  with check (user_id = auth.uid() and app.is_member(organization_id));
create policy brain_delete_own on public.brain_entries for delete to authenticated
  using (user_id = auth.uid() or app.is_admin(organization_id));
