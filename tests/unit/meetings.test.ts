// Calendly → meeting rows mapping, change detection and the Yung tag.  Tags: MEETINGS
import { describe, expect, it } from 'vitest'
import { bookedByYung, eventsToRefresh, toRows, type CalendlyEvent } from '@/lib/meetings/calendly'
import { MONTH_RE, addMonths, monthGrid, monthTitle } from '@/lib/meetings/month'

const event: CalendlyEvent = {
  uri: 'https://api.calendly.com/scheduled_events/E1', name: '20 Minute Meeting', status: 'active',
  start_time: '2026-11-20T10:00:00.000000Z', end_time: '2026-11-20T10:20:00.000000Z', updated_at: '2026-11-03T08:00:00Z',
  location: { type: 'google_conference', join_url: 'https://meet.google.com/xyz' },
}

describe('toRows', () => {
  it('maps one row per invitee with tracking, answers and status', () => {
    const rows = toRows(event, [
      { uri: 'https://api.calendly.com/scheduled_events/E1/invitees/I1', name: 'Pat Founder', email: 'Pat@Acme.io', status: 'active',
        questions_and_answers: [{ question: 'Company', answer: 'Acme' }], tracking: { utm_source: 'Yung' }, created_at: '2026-11-03T07:00:00Z' },
      { uri: 'https://api.calendly.com/scheduled_events/E1/invitees/I2', email: 'x@y.z', status: 'canceled', cancellation: { reason: 'Busy' }, rescheduled: true },
    ])
    expect(rows[0]).toMatchObject({ email: 'pat@acme.io', utm_source: 'yung', status: 'booked', join_url: 'https://meet.google.com/xyz',
      answers: [{ question: 'Company', answer: 'Acme' }], booked_at: '2026-11-03T07:00:00Z', event_name: '20 Minute Meeting' })
    expect(rows[1]).toMatchObject({ status: 'cancelled', cancel_reason: 'Busy', rescheduled: true, name: '', utm_source: '' })
  })

  it('a cancelled event cancels its invitees; non-http locations are not links', () => {
    const [r] = toRows({ ...event, status: 'canceled', location: { type: 'physical', location: 'Office, 2nd floor' } },
      [{ uri: 'https://api.calendly.com/scheduled_events/E1/invitees/I3', status: 'active' }])
    expect(r).toMatchObject({ status: 'cancelled', join_url: '' })
  })
})

describe('eventsToRefresh', () => {
  it('fetches invitees only for new or changed events', () => {
    const stored = new Map<string, string | null>([[event.uri, '2026-11-03T08:00:00Z']])
    expect(eventsToRefresh([event], stored)).toEqual([])
    expect(eventsToRefresh([{ ...event, updated_at: '2026-11-03T09:00:00Z' }], stored)).toHaveLength(1)
    expect(eventsToRefresh([{ ...event, uri: 'https://api.calendly.com/scheduled_events/E2' }], stored)).toHaveLength(1)
  })
})

describe('booked by Yung', () => {
  it('from the tracked link or an email Yung found', () => {
    const yung = new Set(['pat@acme.io'])
    expect(bookedByYung({ utm_source: 'yung', invitee_email: 'other@x.io' }, yung)).toBe(true)
    expect(bookedByYung({ utm_source: '', invitee_email: 'Pat@Acme.io' }, yung)).toBe(true)
    expect(bookedByYung({ utm_source: 'linkedin', invitee_email: 'someone@else.io' }, yung)).toBe(false)
    expect(bookedByYung({ utm_source: '', invitee_email: '' }, yung)).toBe(false)
  })
})

describe('month calendar', () => {
  it('covers the month in whole Monday–Sunday weeks', () => {
    const nov = monthGrid('2026-11') // 1 Nov 2026 is a Sunday
    expect(nov[0]).toEqual(['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01'])
    expect(nov.at(-1)!.at(-1)).toBe('2026-12-06')
    expect(nov.every((w) => w.length === 7)).toBe(true)
    expect(nov.flat()).toContain('2026-11-30')
    const feb = monthGrid('2027-02') // starts on a Monday, 28 days: exactly 4 weeks
    expect(feb).toHaveLength(4)
    expect(feb[0]![0]).toBe('2027-02-01')
  })

  it('moves between months across years', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(addMonths('2026-11', -13)).toBe('2025-10')
    expect(monthTitle('2026-11')).toBe('November 2026')
    expect(MONTH_RE.test('2026-13')).toBe(false)
    expect(MONTH_RE.test('2026-11')).toBe(true)
  })
})
