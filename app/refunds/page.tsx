// Refund and cancellation policy (public).  Tags: BILLING
import type { Metadata } from 'next'
import { CONTACT_EMAIL, Policy, PublicShell } from '@/components/layout/public-shell'

export const metadata: Metadata = { title: 'Refunds and cancellation' }

export default function Refunds() {
  return (
    <PublicShell>
      <Policy title="Refunds and cancellation" updated="10 November 2026">
        <h2>Free trial</h2>
        <p>Every company gets 30 days free, with no card needed. If you choose a plan during the trial, the first charge happens when the trial ends; cancel before then and you&apos;re never charged.</p>

        <h2>Cancelling</h2>
        <p>An admin can cancel any time from Settings → Billing → Manage billing. Your plan keeps working until the end of the month you&apos;ve paid for and then isn&apos;t renewed. Your data stays; AI features and new invitations stop until you choose a plan again.</p>

        <h2>Refunds</h2>
        <ul>
          <li>If you&apos;re charged and email us within 7 days of that charge, we refund it in full.</li>
          <li>We also refund any duplicate charge, or a charge for a month in which the service was unavailable to you for more than 3 days in a row because of a fault on our side.</li>
          <li>Otherwise, monthly payments aren&apos;t refunded for the part of a month you didn&apos;t use.</li>
        </ul>
        <p>Refunds go back to the card or account you paid with, through Dodo Payments, usually within 5 to 10 working days.</p>

        <h2>Changing plans</h2>
        <p>You can move between Starter and Agency from Manage billing. The change, and any difference in price, is shown before you confirm.</p>

        <h2>Contact</h2>
        <p>For refunds or billing questions, email <a className="link" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> with your company name and the date of the charge.</p>
      </Policy>
    </PublicShell>
  )
}
