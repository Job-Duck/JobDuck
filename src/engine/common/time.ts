export const MS_PER_SECOND = 1000
export const SECONDS_PER_MINUTE = 60
export const MINUTES_PER_HOUR = 60
export const HOURS_PER_DAY = 24
export const MS_PER_MINUTE = SECONDS_PER_MINUTE * MS_PER_SECOND
export const MS_PER_HOUR = MINUTES_PER_HOUR * MS_PER_MINUTE
export const MS_PER_DAY = HOURS_PER_DAY * MS_PER_HOUR

const twoDigits = (value: number) => String(value).padStart(2, '0')

/** The calendar date of `date` in this computer's time zone, as YYYY-MM-DD. */
export const localDate = (date: Date) => `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`

export const nowIso = () => new Date().toISOString()
