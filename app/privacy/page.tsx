// Privacy policy (public).  Tags: BILLING SEC-PII
import type { Metadata } from 'next'
import { CONTACT_EMAIL, Policy, PublicShell } from '@/components/layout/public-shell'

export const metadata: Metadata = { title: 'Privacy policy' }

export default function Privacy() {
  return (
    <PublicShell>
      <Policy title="Privacy policy" updated="10 November 2026">
        <p>This explains what Corvus collects, why, who helps us run it, and your choices. We only use your data to run the service for your company.</p>

        <h2>What we collect</h2>
        <ul>
          <li><b>Account details:</b> name, work email, password (stored hashed by our sign-in provider; we never see it) and your role in each company.</li>
          <li><b>Your company&apos;s work:</b> tasks, comments, files, daily reports, approvals, meetings, leads, LinkedIn prospects and conversations you paste in, content drafts, voice profiles and audits.</li>
          <li><b>Connections you add:</b> a Calendly token and, if you choose, your own Gemini key. Both are stored encrypted and used only for your company.</li>
          <li><b>Billing:</b> your plan and subscription status. Card details go to Dodo Payments, never to us.</li>
          <li><b>Security records:</b> sign-in attempts (with network and email kept as one-way hashes, and refused emails for 7 days) and an audit log of changes in your company.</li>
          <li><b>Device settings:</b> if you turn on pop-ups, the push subscription for that browser.</li>
        </ul>

        <h2>How we use it</h2>
        <p>To run the service: show your team its work, send the notifications you&apos;ve turned on, sync your Calendly bookings, draft AI text when you ask for it, count AI use against your plan, bill your plan and keep accounts secure. We don&apos;t sell your data or show ads, and we don&apos;t train AI models on your company&apos;s content.</p>
        <p>When you ask for an AI draft, the text it needs (for example a prospect&apos;s profile and your company details) is sent to Google&apos;s Gemini API. Unless your company uses its own paid Gemini key, those requests go through Google&apos;s free tier, where Google may use them to improve its products, and may have people review them. Don&apos;t paste anything into AI features that you wouldn&apos;t want handled that way.</p>

        <h2>Who helps us run it</h2>
        <ul>
          <li><b>Supabase</b>: database, sign-in and file storage (servers in Mumbai, India).</li>
          <li><b>Zoho Catalyst</b>: hosting the app (India data centre).</li>
          <li><b>Google (Gemini API)</b>: writes AI drafts from the text you send it. <b>Cloudflare Workers AI</b>: makes images.</li>
          <li><b>Calendly</b>: only if you connect it; we read your bookings.</li>
          <li><b>Dodo Payments</b>: checkout, payments, invoices and tax as our merchant of record.</li>
          <li><b>Supabase and Resend</b>: send emails such as sign-in links, codes and notifications.</li>
        </ul>
        <p>Each gets only what it needs for its part, and some may process data outside India.</p>

        <h2>Who in your company can see what</h2>
        <p>Members see their own work; admins and reviewers see the team&apos;s work, leads and meetings; settings, billing and connections are admin-only. No other company can see your company&apos;s data.</p>

        <h2>How long we keep it</h2>
        <p>While your company uses the service. After a company is closed we delete its data within 90 days, unless the law requires us to keep some (such as billing records).</p>

        <h2>Your choices</h2>
        <p>You can update your name and notification settings in Settings, and turn off email or pop-up notifications. To get a copy of your data, correct it or delete it, email <a className="link" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. We reply within 30 days.</p>

        <h2>Cookies</h2>
        <p>We use only the cookies needed to keep you signed in and remember which company you&apos;re working in. No advertising or tracking cookies.</p>

        <h2>Changes</h2>
        <p>If we change this policy in a way that matters, we&apos;ll tell admins by email before it takes effect.</p>
      </Policy>
    </PublicShell>
  )
}
