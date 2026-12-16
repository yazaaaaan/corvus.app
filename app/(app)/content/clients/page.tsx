// Content → Clients.  Tags: CONTENT
import type { Metadata } from 'next'
import { PeopleList } from '../people-list'

export const metadata: Metadata = { title: 'Clients · Content' }

export default function Page() {
  return <PeopleList kind="client" />
}
