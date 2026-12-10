import { describe, expect, test } from 'bun:test'
import { MIN_EVIDENCE_LENGTH, evidenceInBody, normaliseMailText } from '../src/engine/mail/evidence'

const char = (code: number) => String.fromCharCode(code)
const RIGHT_SINGLE = char(0x2019)
const LEFT_DOUBLE = char(0x201c)
const RIGHT_DOUBLE = char(0x201d)
const NBSP = char(0xa0)

/** A hand-written, fictional thread: its subject and snippet say nothing about the decision; only the body does. */
const NEUTRAL_SUBJECT_FIXTURE = {
  subject: 'Update from Acme',
  snippet: 'A note about your application status',
  body: [
    'Hi there,',
    '',
    'Thank you for your interest in Acme and for the time you spent on your application for the Data Engineer role.',
    `After careful review, we${RIGHT_SINGLE}ve decided not to progress your application at this time.`,
    `We${RIGHT_SINGLE}ll keep your details on file and wish you the best in your search.`,
    '',
    'The Acme Talent Team',
  ].join('\n'),
}

describe('evidenceInBody', () => {
  test('a straight-quoted quote matches a body with curly quotes, and the other way round', () => {
    const body = `They said ${LEFT_DOUBLE}we${RIGHT_SINGLE}re moving forward with other candidates${RIGHT_DOUBLE} today.`
    expect(evidenceInBody(body, '"we\'re moving forward with other candidates"')).toBe(true)
    expect(evidenceInBody('We\'re moving forward with other candidates.', `We${RIGHT_SINGLE}re moving forward with other candidates`)).toBe(true)
  })

  test('a non-breaking space and a line wrap in the body match plain spaces in the quote', () => {
    const body = `We have decided${NBSP}to move\r\n  forward with   other\tcandidates for this role.`
    expect(evidenceInBody(body, 'We have decided to move forward with other candidates')).toBe(true)
    expect(evidenceInBody('We have decided to move forward with other candidates', `We have decided${NBSP}to move\nforward with other candidates`)).toBe(true)
  })

  test('a quote of at most the minimum length fails even when it is in the body', () => {
    const body = 'Thank you for applying. We received it.'
    const atMinimum = 'Thank you for a'
    expect(atMinimum).toHaveLength(MIN_EVIDENCE_LENGTH)
    expect(evidenceInBody(body, atMinimum)).toBe(false)
    expect(evidenceInBody(body, 'Thank you for ap')).toBe(true)
    expect(evidenceInBody(body, `  ${atMinimum}  `)).toBe(false)
    expect(evidenceInBody(body, '')).toBe(false)
  })

  test('a quote that differs by one word fails', () => {
    expect(evidenceInBody('We will not be moving forward with your application.', 'We will not be moving ahead with your application.')).toBe(false)
  })

  test('a quote present only in the subject fails, since only the body is passed', () => {
    const subject = 'Your application to Acme was not successful'
    const body = 'Hello,\n\nPlease see the portal for the latest on your application.'
    expect(evidenceInBody(body, subject)).toBe(false)
    expect(evidenceInBody(`${subject}\n\n${body}`, subject)).toBe(true)
  })

  test('normaliseMailText maps every Unicode space to one plain space and trims', () => {
    const spaces = [0x2003, 0x2009, 0x202f, 0x3000, 0x2028].map(char)
    expect(normaliseMailText(`${spaces[0]} a${spaces[1]}b${spaces[2]}${spaces[3]}c${spaces[4]}d ${NBSP}`)).toBe('a b c d')
  })
})

describe('the neutral-subject fixture', () => {
  test('the rejection quote, with straight apostrophes, is found in the body with curly ones', () => {
    expect(NEUTRAL_SUBJECT_FIXTURE.body).toContain(RIGHT_SINGLE)
    expect(evidenceInBody(NEUTRAL_SUBJECT_FIXTURE.body, "After careful review, we've decided not to progress your application at this time.")).toBe(true)
  })

  test('a quote taken from the subject or the snippet is not found in the body', () => {
    expect(evidenceInBody(NEUTRAL_SUBJECT_FIXTURE.body, NEUTRAL_SUBJECT_FIXTURE.subject)).toBe(false)
    expect(evidenceInBody(NEUTRAL_SUBJECT_FIXTURE.body, NEUTRAL_SUBJECT_FIXTURE.snippet)).toBe(false)
    expect(evidenceInBody(NEUTRAL_SUBJECT_FIXTURE.body, `${NEUTRAL_SUBJECT_FIXTURE.subject}: your application`)).toBe(false)
  })
})
