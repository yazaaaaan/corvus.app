// Terms of service (public).  Tags: BILLING
import type { Metadata } from 'next'
import Link from 'next/link'
import { CONTACT_EMAIL, Policy, PublicShell } from '@/components/layout/public-shell'

export const metadata: Metadata = { title: 'Terms of service' }

export default function Terms() {
  return (
    <PublicShell>
      <Policy title="Terms of service" updated="10 November 2026">
        <p>These terms cover your use of Corvus (&ldquo;the service&rdquo;), a web app for planning a team&apos;s work, reviewing it, tracking meetings and drafting LinkedIn outreach and content. The service is run by Atmors (&ldquo;we&rdquo;). By creating a company or signing in, you agree to these terms on behalf of yourself and your company.</p>

        <h2>Accounts</h2>
        <ul>
          <li>The person who creates a company is its owner and decides who joins it. You&apos;re responsible for the people you invite and what they do in the service.</li>
          <li>Keep your sign-in details private. Tell us straight away if you think someone else has used your account.</li>
          <li>You must be able to make a binding agreement for your company.</li>
        </ul>

        <h2>Plans, trial and payment</h2>
        <ul>
          <li>Every company starts with a 30-day free trial. After it ends, AI features and new invitations stop until a paid plan is chosen; your data stays.</li>
          <li>Paid plans are billed monthly in advance through Dodo Payments, our merchant of record, which collects any tax that applies. Plan prices and limits are on the <Link className="link" href="/pricing">pricing page</Link>.</li>
          <li>You can cancel any time; see <Link className="link" href="/refunds">refunds and cancellation</Link>. We may change prices with at least 30 days&apos; notice by email before your next renewal.</li>
        </ul>

        <h2>AI features</h2>
        <ul>
          <li>Scout, Content and Audit use AI models (Google Gemini; images through Cloudflare). AI output can be wrong or unsuitable. Read every draft before you send or publish it; you&apos;re responsible for what you send.</li>
          <li>Each plan includes a number of AI actions a month. If you add your own Gemini key, those requests run on it and Google&apos;s terms and charges for that key apply.</li>
          <li>LinkedIn messages drafted in the service are sent by you, by hand, from your own account. Follow LinkedIn&apos;s rules and the laws on unsolicited messages where you and your prospects are.</li>
        </ul>

        <h2>Acceptable use</h2>
        <p>Don&apos;t use the service to break the law, send spam, harass anyone, infringe others&apos; rights, upload malware, try to get into other companies&apos; data, or overload or reverse-engineer the service. We may suspend a company that does, and will tell you why where we can.</p>

        <h2>Your data</h2>
        <p>Your company&apos;s content stays yours. You give us permission to store and process it only to run the service for you, as described in the <Link className="link" href="/privacy">privacy policy</Link>. You can ask us to export or delete it.</p>

        <h2>Availability and changes</h2>
        <p>We work to keep the service running and your data safe, but we can&apos;t promise it will never be interrupted. We may improve or change features; if a change removes something you pay for, we&apos;ll tell you in advance.</p>

        <h2>Liability</h2>
        <p>The service is provided &ldquo;as is&rdquo;. To the extent the law allows, we aren&apos;t liable for indirect or consequential loss (such as lost profits or lost deals), and our total liability for any claim is limited to what you paid us in the 3 months before it. Nothing here limits liability that can&apos;t be limited by law.</p>

        <h2>Ending</h2>
        <p>You can stop using the service and cancel at any time. We may end these terms if you seriously breach them. After a company is closed we delete its data within 90 days, unless the law requires us to keep some of it.</p>

        <h2>Law and contact</h2>
        <p>These terms are governed by the laws of India, and the courts of Lucknow, Uttar Pradesh, have jurisdiction. Questions: <a className="link" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
      </Policy>
    </PublicShell>
  )
}
