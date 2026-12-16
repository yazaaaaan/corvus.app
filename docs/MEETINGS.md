# Meetings (Calendly)

Every booking on the organization's Calendly appears in **Meetings** automatically.
Nobody adds meetings by hand. Admins and reviewers only: names, emails and answers
are confidential.

* **Month** (opens first): the whole month as a calendar, every booking in its day
  (green = booked by Yung, grey = outside Yung, struck through = cancelled). Use
  ‹ › to change month; pick a day to open it in full.
* **Day:** one date (org time zone) in full: join link, answers and outcome.
* **Upcoming:** everything from now on, grouped by day.
* **Past:** the last 90 days; mark each meeting **Held** or **No-show**, which gives a
  show-up rate for Yung vs. outside Yung.

Each meeting is tagged **Booked by Yung** or **Outside Yung**. Yung's booking link
carries `?utm_source=yung`, which Calendly stores with the booking; as a backup, a
booking whose email matches one of Yung's founders is also tagged. Yung's bookings
also show on that person's lead and conversation in **Leads**.

## How bookings arrive

OPS reads them from Calendly's API with a personal access token. That works on **every
Calendly plan, Free included** (only webhooks need a paid plan, and they aren't used).

| Trigger | When |
|---|---|
| Database scheduler (pg_cron → `/api/cron/calendly`) | **Every 30 seconds**, with OPS open or not. Its token lives only in Supabase Vault (`calendly_cron_token`) |
| Someone opens **Meetings** | If the last fetch is over 2 minutes old; the page shows at once and new bookings appear a moment later |
| **Sync now** button | Immediately |
| GitHub Actions (`.github/workflows/calendly-sync.yml`) | Every hour, once the `CRON_SECRET` repo secret is set (optional backup) |
| Vercel Cron (`vercel.json`) | Daily, as a backstop |

Each fetch covers bookings from 30 days ago to 180 days ahead and only re-reads events
Calendly changed. New upcoming bookings alert admins once each (in-app, push, email).
Cancellations and reschedules update the meeting.

## Setup (once)

1. **Calendly token:** Calendly → **Integrations → API & Webhooks → Personal access
   tokens → Generate new token**. Copy it.
2. **Vercel:** project → **Settings → Environment Variables** → add `CALENDLY_TOKEN`
   (Production) = the token. Redeploy (Deployments → ⋯ → Redeploy).
3. **OPS:** Settings → **Calendly** → **Use Calendly for this organization**. The first
   fetch runs at once. Existing bookings are imported without alerts.
4. **Extra hourly backup (optional):** GitHub → repo → **Settings → Secrets and
   variables → Actions → New repository secret** → name `CRON_SECRET`, value = the same
   `CRON_SECRET` as in Vercel.

## Security

* The token is server-only (Vercel env), used only for read-only GETs to
  `api.calendly.com`, and never logged or sent to the browser.
* Meetings are written only by the server sync (service role → `calendly_sync_meetings`).
  Users can only set a past meeting's outcome (`set_meeting_outcome`, admins/reviewers).
* Only `https://api.calendly.com/` invitee URIs and `http(s)` join links are stored;
  answers are rendered as plain text.
