import { describe, expect, test } from 'bun:test'
import { needsYouHandledPath } from '../web/src/lib/api'
import { CARD_FOLD_KEYS } from '../web/src/lib/card-folds'
import { type MailSortRow, keptCount, sortedCountsLine } from '../web/src/lib/mail-sort'
import {
  NEEDS_YOU_MAIL_TITLE, TO_CONFIRM, gmailThreadUrl, groupHeading, groupNeedsYou, needsRoundConfirm, roundText, threadCount, threadHeading,
} from '../web/src/lib/needs-you'
import type { NeedsYouThread, UpcomingInterview } from '../web/src/lib/types'
import { UPCOMING_INTERVIEWS_TITLE, WHEN_BADGES, interviewTime, interviewTimeText, isSoon, upcomingSummary, upcomingTitle } from '../web/src/lib/upcoming-interviews'

const LOCALE = 'en-US'
const UTC = 'UTC'

const thread = (fields: Partial<NeedsYouThread> = {}): NeedsYouThread => ({
  thread_id: 'abc123',
  kind: 'interviews',
  label: 'Job Duck/Interviews',
  account: 'you@example.com',
  checked_at: '2026-12-10T09:00:00.000Z',
  company: 'Acme',
  application: null,
  round: null,
  ...fields,
})

const interview = (when: UpcomingInterview['when'], id = 1): UpcomingInterview => ({
  id, application: { id: 10 + id, company: 'Acme', title: 'Software Engineer' }, stage_type: 'technical',
  scheduled_at: '2026-12-11T15:00', when,
})

describe('Mail Waiting On You groups', () => {
  test('come in the order Offers, Interviews, Assessments, Recruiters, each with its count', () => {
    const threads = [
      thread({ thread_id: 'r1', kind: 'recruiters' }),
      thread({ thread_id: 'i1', kind: 'interviews' }),
      thread({ thread_id: 'a1', kind: 'assessments' }),
      thread({ thread_id: 'o1', kind: 'offers' }),
      thread({ thread_id: 'i2', kind: 'interviews' }),
    ]
    const groups = groupNeedsYou(threads)
    expect(groups.map(groupHeading)).toEqual(['Offers (1)', 'Interviews (2)', 'Assessments (1)', 'Recruiters (1)'])
    expect(groups[1]!.threads.map((row) => row.thread_id)).toEqual(['i1', 'i2'])
  })

  test('leave out kinds with no thread, and are empty for no threads', () => {
    expect(groupNeedsYou([thread({ kind: 'offers' })]).map((group) => group.kind)).toEqual(['offers'])
    expect(groupNeedsYou([])).toEqual([])
  })

  test('count threads in Title Case', () => {
    expect(threadCount(1)).toBe('1 Thread')
    expect(threadCount(3)).toBe('3 Threads')
    expect(NEEDS_YOU_MAIL_TITLE).toBe('Mail Waiting On You')
  })
})

describe('the Gmail link', () => {
  test('opens the thread under the account it was sorted from', () => {
    expect(gmailThreadUrl(thread({ thread_id: '18c2f0a9b', account: 'you@example.com' })))
      .toBe('https://mail.google.com/mail/u/you@example.com/#all/18c2f0a9b')
  })

  test('falls back to the first signed-in account and encodes odd ids', () => {
    expect(gmailThreadUrl(thread({ thread_id: 'a/b#c', account: null }))).toBe('https://mail.google.com/mail/u/0/#all/a%2Fb%23c')
    expect(gmailThreadUrl(thread({ account: '  ' }))).toBe('https://mail.google.com/mail/u/0/#all/abc123')
  })

  test('is never anything but a Gmail address', () => {
    expect(new URL(gmailThreadUrl(thread({ account: 'evil.example.com/../x' }))).origin).toBe('https://mail.google.com')
  })
})

describe('a kept thread row', () => {
  test('an interview with no recorded round is To Confirm; one with a round, or another kind, is not', () => {
    expect(TO_CONFIRM).toBe('To Confirm')
    expect(needsRoundConfirm(thread({ kind: 'interviews', round: null }))).toBe(true)
    expect(needsRoundConfirm(thread({ kind: 'interviews', round: { id: 1, stage_type: 'technical', scheduled_at: null } }))).toBe(false)
    expect(needsRoundConfirm(thread({ kind: 'offers', round: null }))).toBe(false)
  })

  test('names the matched application, else the sender company, else Unknown Company', () => {
    expect(threadHeading(thread({ application: { id: 1, company: 'Globex', title: 'Platform Engineer' } })))
      .toEqual({ company: 'Globex', title: 'Platform Engineer' })
    expect(threadHeading(thread({ company: 'Northwind' }))).toEqual({ company: 'Northwind', title: null })
    expect(threadHeading(thread({ company: null }))).toEqual({ company: 'Unknown Company', title: null })
  })

  test('shows the recorded round with its date, or its type alone without one', () => {
    const round = { id: 4, stage_type: 'phone_screen', scheduled_at: '2026-12-12T10:30:00Z' }
    expect(roundText(thread({ round }), LOCALE, UTC)).toBe('Phone Screen · Sat, Dec 12 · 10:30 AM')
    expect(roundText(thread({ round: { ...round, scheduled_at: null } }), LOCALE, UTC)).toBe('Phone Screen')
    expect(roundText(thread({ round: null }))).toBeNull()
  })

  test('marks it handled at a path with the thread id encoded', () => {
    expect(needsYouHandledPath('18c2f0a9b')).toBe('/api/needs-you/18c2f0a9b/handled')
    expect(needsYouHandledPath('a/b')).toBe('/api/needs-you/a%2Fb/handled')
  })
})

describe('Upcoming Interviews', () => {
  test('shows a timestamp as a day and a time in the given zone', () => {
    expect(interviewTime('2026-12-16T18:00:00Z', LOCALE, UTC)).toEqual({ day: 'Wed, Dec 16', time: '6:00 PM' })
    expect(interviewTimeText('2026-12-16T18:00:00Z', LOCALE, UTC)).toBe('Wed, Dec 16 · 6:00 PM')
  })

  test('shows a bare date as that local day with no time', () => {
    expect(interviewTime('2026-12-16', LOCALE)).toEqual({ day: 'Wed, Dec 16', time: null })
    expect(interviewTimeText('2026-12-16', LOCALE)).toBe('Wed, Dec 16')
  })

  test('reads a timestamp without a zone as local time', () => {
    const local = new Date(2026, 11, 16, 9, 0)
    expect(interviewTime('2026-12-16T09:00', LOCALE).time).toBe(local.toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' }))
  })

  test('keeps an unreadable date as it is', () => {
    expect(interviewTime('soon', LOCALE)).toEqual({ day: 'soon', time: null })
  })

  test('highlights today and tomorrow only', () => {
    expect(isSoon(interview('today'))).toBe(true)
    expect(isSoon(interview('tomorrow'))).toBe(true)
    expect(isSoon(interview('later'))).toBe(false)
    expect(WHEN_BADGES).toEqual({ today: 'Today', tomorrow: 'Tomorrow' })
  })

  test('title the card with the count and summarise how many are today or tomorrow, in Title Case', () => {
    expect(UPCOMING_INTERVIEWS_TITLE).toBe('Upcoming Interviews')
    expect(upcomingTitle(3)).toBe('Upcoming Interviews (3)')
    expect(upcomingSummary([interview('today', 1), interview('tomorrow', 2), interview('later', 3)])).toBe('Next 14 Days · 2 Today Or Tomorrow')
    expect(upcomingSummary([interview('later')])).toBe('Next 14 Days')
  })

  test('both cards fold under their own keys', () => {
    expect(CARD_FOLD_KEYS.upcomingInterviews).toBe('applications-fold-upcoming-interviews')
    expect(CARD_FOLD_KEYS.needsYouMail).toBe('applications-fold-needs-you-mail')
  })
})

describe('the sort-mail result line', () => {
  const sorted: MailSortRow = {
    id: 1, started_at: '2026-12-01T08:00:00.000Z', finished_at: '2026-12-01T08:05:00.000Z', source: 'dashboard', host: 'claude',
    outcome: 'sorted', applications: 3, rejections: 1, untouched: 12, detail: null, error: null,
  }

  test('names the threads kept in the Inbox', () => {
    const kept = { ...sorted, interviews: 2, assessments: 1, offers: 1, recruiters: 0 }
    expect(keptCount(kept)).toBe(4)
    expect(sortedCountsLine(kept)).toBe('Moved 3 to Applications, 1 to Rejections, kept 4 in the Inbox for you, left 12 untouched')
  })

  test('leaves the kept part out when none was kept or an older server sent no kept counts', () => {
    expect(keptCount(sorted)).toBe(0)
    expect(sortedCountsLine({ ...sorted, interviews: 0, offers: null })).toBe('Moved 3 to Applications, 1 to Rejections, left 12 untouched')
  })
})
