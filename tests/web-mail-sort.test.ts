import { describe, expect, test } from 'bun:test'
import { SORTING_MAIL_TOOLTIP, elapsedClock, sortingElapsed, sortingStatusLine } from '../web/src/lib/mail-sort'

describe('the elapsed sort clock', () => {
  test('formats seconds as m:ss', () => {
    expect(elapsedClock(0)).toBe('0:00')
    expect(elapsedClock(45_000)).toBe('0:45')
    expect(elapsedClock(108_000)).toBe('1:48')
    expect(elapsedClock(725_000)).toBe('12:05')
  })

  test('drops partial seconds and never runs below zero', () => {
    expect(elapsedClock(59_999)).toBe('0:59')
    expect(elapsedClock(-3_000)).toBe('0:00')
  })

  test('counts from the server start time, or 0:00 without one', () => {
    const startedAt = '2026-12-01T14:47:00.000Z'
    expect(sortingElapsed(startedAt, Date.parse(startedAt) + 45_000)).toBe('0:45')
    expect(sortingElapsed(null, Date.now())).toBe('0:00')
  })
})

describe('the status line while a sort runs', () => {
  test('names the start in short local time, in Title Case', () => {
    const line = sortingStatusLine('2026-12-01T14:47:00.000Z', 'en-US', 'UTC')
    expect(line.replace(/\s/gu, ' ')).toBe('Sorting Your Job Mail · Started 2:47 PM')
  })

  test('the running tooltip has the decided text', () => {
    expect(SORTING_MAIL_TOOLTIP).toBe(
      'Your agent is sorting your job mail in the background. It usually takes a few minutes. You can keep using the dashboard, and your inbox updates as threads move.',
    )
  })
})
