# Content (admins only for now)

LinkedIn content we make for our own team (**In-house**) and for **Clients**.

- **In-house / Clients**: the people we make content for — name, LinkedIn,
  role or company, posts per week, status (active, paused, ended), start date
  (clients), writer and designer (OPS team members), notes. Each card shows
  posts done this week against the target.
- **Board** (open a person): posts move Idea → Writing → Design → Review →
  Scheduled → Posted, with topic, due date, who's responsible, notes/draft,
  the live post link and a media link (for AI-made media, e.g. Higgsfield,
  later). Moving to Posted records when.
- **This week**: everything due this week or overdue, and each active
  person's posts this week vs target (weeks run Monday–Sunday, org time zone).

Access: admins only (RLS `app.is_admin`; every write through the
`*_content_*` functions). Opening it to the team later is a policy change.
Migration: `20261106000100_content.sql`.
