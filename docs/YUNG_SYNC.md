# Yung → Atomos OPS sync

Yung (the cold-email agent) runs on the founder's Windows laptop and can't move
to Vercel. OPS can't reach the laptop, and the laptop is never exposed to the
internet. A small script, `scripts/yung-sync.mjs`, runs **on the laptop** next to
Yung and bridges the two through Supabase:

```
Yung (laptop) ── yung-sync, every ~2 min ──▶ Supabase RPCs ◀── Atomos OPS (Vercel)
  yung.db (read-only) → pushes a snapshot         Leads pages read the mirror (RLS)
  dashboard API ← applies queued decisions, acks     Approve / Edit / Reject → queued decision
```

Each cycle the script:

1. pulls decisions admins queued in OPS (approve / reject / edit),
2. applies them through Yung's local dashboard (`127.0.0.1:5555`) and acks each one
   (`applied`, or `failed` with Yung's reason, e.g. "already sent"),
3. reads Yung's SQLite file **read-only** and pushes a snapshot of companies,
   founders, signals, emails and reply threads.

Yung stays the source of truth: a draft shows as approved or sent in OPS only after
Yung's next push says so. Until then OPS shows "waiting for Yung…". Decisions
Yung hasn't picked up after 24 h show as stale.

Why SQLite and not only the HTTP API: Yung's list endpoints are capped (200
prospects, 25 sent emails, 100 conversations), so a full snapshot built from them
would make OPS delete older rows. The database file is opened read-only; the API is
used for status and for applying decisions.

## One-time setup

1. **Create a sync key.** In OPS go to **Settings → Yung → Create sync key** (admins
   only). Copy it now: it is shown once. OPS stores only its SHA-256 hash.
2. **On the laptop**, in a checkout of this repo (Node **22.5+**; check with `node -v`):

   ```powershell
   npm ci
   copy .env.example .env.local
   ```

   Fill in `.env.local` (git-ignored):

   | Variable | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | the project URL (`https://….supabase.co`) |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the **anon / publishable** key. Never the service-role key. |
   | `YUNG_SYNC_KEY` | the key from step 1 (`hsk_…`) |
   | `YUNG_DIR` | Yung's folder (default `C:\Users\Acer\yung`) |
   | `YUNG_URL` | Yung's dashboard (default `http://127.0.0.1:5555`; must be loopback) |
   | `YUNG_SYNC_INTERVAL` | seconds between syncs (default 120, minimum 30) |

3. **Check it can read Yung** (contacts nothing):

   ```powershell
   npm run yung:sync -- --dry-run
   ```

## Running it

In two terminals on the laptop:

```powershell
yung dashboard        # Yung's local API; the sync applies decisions through it
npm run yung:sync     # syncs every 2 minutes; leave it running
```

Other modes:

* `npm run yung:sync -- --once`: one cycle, then exit (handy for Task Scheduler).
* `npm run yung:sync -- --full`: resend every row, e.g. after OPS data was reset.

To start it at log-on, create a Windows Task Scheduler task that runs
`npm run yung:sync` in the repo folder "At log on".

The script logs counts only, for example:

```
[yung-sync 10:02:11] pushed companies 39 (2 changed), prospects 12 (1 changed), outbox 30 (3 changed), conversations 4 (0 changed)
[yung-sync 10:02:11] decisions: 2 applied, 0 refused by Yung
```

## What it may and may not do

* Reads `<YUNG_DIR>/data/yung.db` with a read-only connection. Never writes to it.
* Reads the dashboard token from `<YUNG_DIR>/data/dashboard-token` at runtime. The
  token is never logged or printed, and is sent only to `127.0.0.1`.
* Calls Yung only for `GET /api/yung/status` and the three decision endpoints:
  `POST /api/outbox/{id}/approve`, `/reject` and `/edit`. It never starts or stops
  Yung, changes settings or sending mode, or triggers discovery.
* If Yung refuses an edit, an approve queued after it is skipped (and marked failed),
  so the original text is never sent by mistake.
* Keeps row fingerprints (hashes only) in `.yung-sync/state.json` (git-ignored) so
  unchanged rows aren't re-sent. Delete it, or use `--full`, to resend everything.

## Troubleshooting

| You see | Do this |
|---|---|
| "Start `yung dashboard` first" | Run `yung dashboard`. Data still syncs; decisions wait until it's up. |
| "Yung refused the dashboard token" | Restart `yung dashboard`; the sync reads the new token on its next cycle. |
| "OPS rejected the sync key" | The key was revoked or replaced. Create a new one in Settings → Yung, update `.env.local`, restart the sync. |
| "Could not reach OPS (Supabase)" | Check the internet connection and `NEXT_PUBLIC_SUPABASE_URL`. |
| "Not configured: …" | Fix the listed `.env.local` values. |
| OPS banner amber (> 10 min) or red (> 1 h) | The sync isn't running or can't reach Supabase. Check the sync terminal. |
| A decision says "Yung refused: …" | That is Yung's own reason (already sent, or its content gate blocked an edit). Edit again or handle it in Yung. |
| A decision shows as stale | Yung hasn't applied it for 24 h because the dashboard or the sync was off. Start both. |
| Rows look out of date after an OPS reset | `npm run yung:sync -- --once --full` |

## Who sees what, and booked meetings

* Leads (prospects' names, emails, threads) is visible to **admins and reviewers** only.
  Plain members don't see the nav entry and the database refuses them.
* Booked meetings come from Calendly automatically (see `docs/MEETINGS.md`): Yung's
  are tagged **Booked by Yung** and also show on the lead and its conversation.

## Security summary

* The sync key is org-scoped, shown once, stored as SHA-256 only, and revocable in
  Settings → Yung. Creating a new key revokes the old one.
* The script uses the **anon** key plus the sync key. The anon role can call only
  `yung_sync_push`, `yung_sync_pull` and `yung_sync_ack`; each hashes the key,
  resolves the organization and rejects anything else. No service-role key on the laptop.
* Pushes are capped (6 MB, row counts per table, at most one every 15 s). Text fields are
  length-limited and only `http(s)` links are kept.
* Email bodies and replies are untrusted. OPS renders them as plain text only: no HTML,
  no markdown, no auto-linking.
* Admins get one alert per batch of new drafts and one per interested / escalated reply
  (deduplicated, no names or emails in the alert text).

## Sync now

**Leads → Sync now** (admins and reviewers) asks the laptop for a fresh snapshot.
OPS can't reach the laptop, so it leaves a request; between its 2-minute syncs the
script checks OPS every 10 seconds (`yung_sync_poll`, a read-only call) and syncs
at once when Sync now was pressed or a new approve / reject / edit is waiting. The
page updates within about 15 seconds. If the laptop is asleep, off or offline, OPS
says so after 45 seconds and keeps showing the last snapshot. The request only asks
for a sync: it never starts, stops or changes Yung.
