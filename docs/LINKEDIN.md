# Scout — LinkedIn outreach (Leads → Scout)

Scout keeps the LinkedIn pipeline and writes the DMs; people do all the
sending by hand. OPS never logs in to LinkedIn and never sends anything, so
there is no risk to the LinkedIn accounts beyond normal use.

## The flow

| Tab | What happens | Who presses what |
|---|---|---|
| **To connect** | Prospects pasted from Sales Navigator (25 at a time) or added by hand. | Open the profile, send a **blank** connection request, press **Request sent** (or tick several: *Mark several as requested*). |
| **Requested** | Waiting for them to accept. | When they accept on LinkedIn, press **Accepted** (or tick several). Scout writes their first DM straight away (Gemini 3.6 Flash). |
| **Accepted** | First DM drafted. | Edit if needed → **Copy and open LinkedIn** → paste in the chat and send → **Sent**. |
| **Messaged** | Waiting for their reply. | When they answer, **Paste their reply**. |
| **Replied** / **Interested** | Gemini 3.8 Flash read the whole conversation, judged it (Qualified / Maybe / Not qualified, with a one-line reason) and drafted your next message. Qualified → Interested. | Edit → copy → send → **Sent**. Next reply: **They replied again**. |
| **Skipped** | Not contacting them. | **Restore** puts them back where they were. |

There is no approval step: whoever sends (admin or reviewer) can copy and send
Scout's drafts. **Sent** records the text actually sent (after any edits), so
the conversation on the card is exactly what went out. Every step has an undo
(Undo request, Undo accepted, Undo last DM, Not interested after all).

### Follow-ups and second tries

If they never answer the first DM, they move to **Follow up** on day 3, 7 and
14 after it (Gemini 3.6 Flash writes each: a light nudge, then one with a
relevant result, then a gracious last one). After follow-up 3 they rest in
**No reply** for 15 days, then appear in **Second try**: pick a different
sending ID and they go back to **To connect** for a new blank request from that
ID (the ID that tried is refused). One second try per person. A reply at any
point stops the follow-ups. Each follow-up counts in Outreach as a follow-up.

## Niches

The bar at the top of Scout lists the niches (e.g. Fintech, AI) with how
many prospects each has; picking one filters every tab to it ("All niches"
shows everyone). **+ Add niche** (admins and reviewers) adds one. Admins can
rename or delete the niche they're viewing; deleting keeps its prospects, with
no niche. Paste from Sales Navigator and Add prospect start on the niche being
viewed; Edit details moves someone to another niche. The first 25 prospects
were put under Fintech.

## Sending IDs

A second bar lists the sending IDs (ATM-01 Kinza, ATM-03 Ajit, …) with how
many prospects each has; picking one shows only that ID's prospects in every
tab (it combines with the niche bar). Each browser remembers the ID it last
picked, so a Chrome profile logged into Ajit's LinkedIn opens Scout on
Ajit's list. Paste and Add prospect start on the ID being viewed. Links open
in whichever LinkedIn account that browser is logged into, so work each ID
from its own Chrome profile (or device).

## Outreach numbers

Scout fills in the sending ID's daily numbers in Outreach as you go:
**sent** (connection requests), **accepted**, **messages** (each DM we send),
**replies** (first reply per person) and **positive** (first time interested).
Undo takes them back off on the day they were counted. Saving a day by hand in
Outreach still replaces the totals.

The page warns at 20 connection requests from one ID in a day.

Outreach → Daily log shows a one-line summary for the day ("4 Nov: 15 IDs used ·
225 requests · 40 DMs · …", from the Outreach numbers) and, for admins and
reviewers, **Who, from Scout**: per sending ID, the names behind that day's
requests, accepts, DMs, follow-ups and replies (`lib/linkedin/day.ts`).
Prospects without a sending ID aren't counted in Outreach.

## Paste from Sales Navigator (up to 25 at once)

1. In Sales Navigator open a search or lead list and scroll to the bottom so
   all 25 people load. Press Ctrl+A, then Ctrl+C.
2. Scout → **Paste from Sales Navigator** → click the box → Ctrl+V. The copied
   HTML is parsed into a detached document (never shown, nothing in it runs) only
   to keep the profile links.
3. **Find people**: Gemini 3.5 Flash-Lite lists the people (name, title, company,
   profile link, signal badges). It only fills a fixed shape, and each person is
   re-checked (LinkedIn link, lengths, at most 25). People already in Scout are
   marked and left unticked.
4. Pick the sending ID, untick anyone, **Add**. They land in **To connect**.

Sales Navigator links (`/sales/lead/…`) keep their case (their ids are
case-sensitive); `/in/` links are lower-cased so each person is matched once.

Sales Navigator links only open in a Sales Navigator account, so for those
prospects the sender's buttons say **Find on LinkedIn**: a LinkedIn people
search for "Name Company" in whatever account is logged in (e.g. Ajit's).
This puts the prospect's name and company in that search link (agreed
2026-11-05; LinkedIn shows them publicly anyway). Sales Navigator's "(+1)"
after a company (more than one current company) is stripped. The Sales
Navigator link stays on the card for whoever does the research.

## Models

One `GEMINI_API_KEY` covers all three:

| Job | Model |
|---|---|
| Reads pasted Sales Navigator pages | Gemini 3.5 Flash-Lite |
| Writes the first DM after they accept | Gemini 3.6 Flash |
| Judges replies, drafts the next message | Gemini 3.8 Flash |

Free tier: $0, but with daily request limits (Scout shows "limit reached";
continue later), and Google may use what is sent (prospects' names, posts and
replies) to improve its products. The paid tier doesn't.

## What Scout knows about Atmors

Built in, from atmors.com (`lib/linkedin/atmors.ts`): what Atmors does, the
three services, the four-step process, why Atmors, the published results
(180,000+ followers, 187% average growth, Jeff Ryan, Derek White, …) and the
30-minute booking link. DMs speak as "we" at Atmors so they work from any
sender's account. Scout never states prices, packages or guarantees (the
site doesn't publish them); it offers a short call instead. Only qualified
prospects get the booking link. Update `atmors.ts` when the site changes.
There is no pitch or settings box any more.

## Who can do what

| | Admin | Reviewer | Member |
|---|---|---|---|
| See Scout and work the whole flow (steps, DMs, replies) | yes | yes | no |
| Delete prospects, rename or delete niches | yes | no | no |

## Setup

- Vercel → Settings → Environment Variables: `GEMINI_API_KEY` (from
  aistudio.google.com → Get API key), then redeploy. Without it, DMs are
  written by hand, and pasting pages and judging replies are off.
- Nothing else: Scout already knows Atmors (see below).

## Safety

- The API key lives only in Vercel; it is never stored in the database or sent
  to the browser.
- Profile text and their replies are copied from LinkedIn and treated as
  untrusted: they go to Gemini inside fenced blocks marked as data, and are
  shown back as plain text only (no HTML, markdown or auto-linking). Prospect
  details and messages are never logged.
- Profile links must be `https://…linkedin.com/…` (checked in the browser and
  again in the database), stored in one spelling, and each person can be on the
  list once.
- Tables are read-only for signed-in users (RLS: admins and reviewers of the
  organization); every change goes through the database functions
  (`set_linkedin_step`, `save_linkedin_draft`, `send_linkedin_message`,
  `unsend_linkedin_message`, `add_linkedin_reply`, …).

Migrations: `20261105000100`–`20261105000600` (500 switches to the DM flow; 600 adds a profile-link column, unused since; 700 strips "(+1)" from companies; 800 adds niches; 900 moving to an ID; 1000 follow-ups and second tries).
