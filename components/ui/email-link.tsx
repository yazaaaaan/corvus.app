// Write-an-email link. Phones: mailto: opens the Gmail (or default mail) app
// instantly with "To" filled. Computers: Gmail's web compose window, since many
// have no mail app configured.  Tags: team
'use client'
import { useEffect, useState } from 'react'
import { IconMail } from '@/components/ui/icons'

const gmailWeb = (to: string) => `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}`

export function EmailLink({ email }: { email: string }) {
  const [phone, setPhone] = useState(false)
  useEffect(() => { setPhone(/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) }, [])
  if (!email) return null
  return phone
    ? <a href={`mailto:${encodeURIComponent(email).replace(/%40/g, '@')}`} className="link inline-flex items-center gap-1.5 break-all"><IconMail className="size-4 shrink-0" />{email}</a>
    : <a href={gmailWeb(email)} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1.5 break-all" title="Write in Gmail"><IconMail className="size-4 shrink-0" />{email}</a>
}
