import type { UpcomingInterview, UpcomingWhen } from './types'

export const UPCOMING_INTERVIEWS_TITLE = 'Upcoming Interviews'

export const UPCOMING_DAYS = 14

export const WHEN_BADGES: Record<Exclude<UpcomingWhen, 'later'>, string> = { today: 'Today', tomorrow: 'Tomorrow' }

export const isSoon = (interview: Pick<UpcomingInterview, 'when'>) => interview.when !== 'later'

export const upcomingTitle = (count: number) => `${UPCOMING_INTERVIEWS_TITLE} (${count})`

export const upcomingSummary = (interviews: readonly Pick<UpcomingInterview, 'when'>[]) => {
  const soon = interviews.filter(isSoon).length
  const window = `Next ${UPCOMING_DAYS} Days`
  return soon > 0 ? `${window} · ${soon} Today Or Tomorrow` : window
}

const BARE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

const DAY_FORMAT: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }
const TIME_FORMAT: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }

export interface InterviewTime {
  day: string
  /** Null when the round was recorded with a date and no time. */
  time: string | null
}

/**
 * The round's day and time in the browser's time zone. A bare date is that local day with no time; a timestamp
 * without a zone is read as local time, as the server reads it.
 */
export function interviewTime(scheduledAt: string, locale?: string, timeZone?: string): InterviewTime {
  const bare = BARE_DATE.exec(scheduledAt)
  if (bare) {
    const date = new Date(Number(bare[1]), Number(bare[2]) - 1, Number(bare[3]))
    return { day: date.toLocaleDateString(locale, DAY_FORMAT), time: null }
  }
  const date = new Date(scheduledAt)
  if (Number.isNaN(date.getTime())) return { day: scheduledAt, time: null }
  return {
    day: date.toLocaleDateString(locale, { ...DAY_FORMAT, timeZone }),
    time: date.toLocaleTimeString(locale, { ...TIME_FORMAT, timeZone }),
  }
}

export const interviewTimeText = (scheduledAt: string, locale?: string, timeZone?: string) => {
  const { day, time } = interviewTime(scheduledAt, locale, timeZone)
  return time ? `${day} · ${time}` : day
}
