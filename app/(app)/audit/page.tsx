// Audit → Profile.  Tags: AUDIT
import type { Metadata } from 'next'
import { AuditList } from './list'

export const metadata: Metadata = { title: 'Profile · Audit' }

export default function Page() {
  return <AuditList kind="profile" />
}
