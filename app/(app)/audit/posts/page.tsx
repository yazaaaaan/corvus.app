// Audit → Posts.  Tags: AUDIT
import type { Metadata } from 'next'
import { AuditList } from '../list'

export const metadata: Metadata = { title: 'Posts · Audit' }

export default function Page() {
  return <AuditList kind="posts" />
}
