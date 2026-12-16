// Content → In-house.  Tags: CONTENT
import type { Metadata } from 'next'
import { PeopleList } from '../people-list'

export const metadata: Metadata = { title: 'In-house · Content' }

export default function Page() {
  return <PeopleList kind="inhouse" />
}
