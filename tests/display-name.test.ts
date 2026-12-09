import { describe, expect, test } from 'bun:test'
import {
  AGENT_WILL_READ, UNKNOWN_COMPANY, UNTITLED_ROLE, applicationName, bareName, displayName, nameLine, postingName, urlHost,
} from '../web/src/lib/display-name'
import type { ApplicationDocument } from '../web/src/lib/types'

const jobDescription = (patch: Partial<ApplicationDocument> = {}): ApplicationDocument => ({
  kind: 'job_description', path: 'applications/application-7/job-description.pdf', absolute_path: null, exists: true,
  original_name: 'Acme role.pdf', ...patch,
})

const application = (patch = {}) => ({
  company: '', title: '', url: null as string | null, documents: [] as ApplicationDocument[], posting_resolved_at: null as string | null,
  ...patch,
})

describe('displayName', () => {
  test('an unread posting with no company or title shows the URL host, with the badge', () => {
    const name = applicationName(application({ url: 'https://boards.greenhouse.io/acme/jobs/1' }))
    expect(name).toEqual({ company: 'boards.greenhouse.io', title: UNTITLED_ROLE, unread: true })
  })

  test('an unread posting from a PDF shows the picked file name, or the stored one when none was kept', () => {
    expect(applicationName(application({ documents: [jobDescription()] }))).toEqual({ company: 'Acme role.pdf', title: UNTITLED_ROLE, unread: true })
    expect(applicationName(application({ documents: [jobDescription({ original_name: null })] })).company).toBe('job-description.pdf')
  })

  test('a read posting shows its company and title with no badge', () => {
    const name = applicationName(application({ company: 'Acme', title: 'Engineer', url: 'https://acme.example.com/jobs/1', posting_resolved_at: '2026-12-08T00:00:00Z' }))
    expect(name).toEqual({ company: 'Acme', title: 'Engineer', unread: false })
  })

  test('a set company and title never get the badge, even before the posting is read', () => {
    expect(applicationName(application({ company: 'Acme', title: 'Engineer' })).unread).toBe(false)
  })

  test('a resolved posting without a company or title keeps the badge and is still never blank or null', () => {
    const name = displayName({ company: null, title: '  ', url: null, documentName: null, resolvedAt: '2026-12-08T00:00:00Z' })
    expect(name).toEqual({ company: UNKNOWN_COMPANY, title: UNTITLED_ROLE, unread: true })
    for (const value of [name.company, name.title]) {
      expect(value.trim()).not.toBe('')
      expect(value).not.toContain('null')
    }
  })

  test('a known company with no title shows where the posting came from as the title', () => {
    expect(displayName({ company: 'Acme', title: '', url: 'https://jobs.example.com/1', documentName: null, resolvedAt: null }))
      .toEqual({ company: 'Acme', title: 'jobs.example.com', unread: true })
  })

  test('Jobs rows use the same rules', () => {
    expect(postingName({ company: '', title: '', url: null, job_description_name: 'applications/application-3/job-description.pdf', resolved_at: null }))
      .toEqual({ company: 'job-description.pdf', title: UNTITLED_ROLE, unread: true })
    expect(postingName({ company: '', title: '', url: null, job_description_name: 'Acme role.pdf', resolved_at: null }).company).toBe('Acme role.pdf')
  })

  test('urlHost reads only http(s) URLs', () => {
    expect(urlHost('https://boards.greenhouse.io/acme')).toBe('boards.greenhouse.io')
    expect(urlHost('ftp://example.com/file')).toBeNull()
    expect(urlHost(null)).toBeNull()
  })

  test('the badge reads Agent Will Read', () => {
    expect(AGENT_WILL_READ).toBe('Agent Will Read')
  })
})

describe('names without a posting link', () => {
  test('a follow-up or an outcome with a blank company or title shows a placeholder, never blank', () => {
    expect(bareName('', '')).toMatchObject({ company: UNKNOWN_COMPANY, title: UNTITLED_ROLE })
    expect(bareName(null, null)).toMatchObject({ company: UNKNOWN_COMPANY, title: UNTITLED_ROLE })
    expect(bareName('Acme', 'Engineer')).toMatchObject({ company: 'Acme', title: 'Engineer' })
  })

  test('an unread application in the outcome match list reads as its host, never a blank line', () => {
    const label = nameLine(applicationName(application({ url: 'https://boards.greenhouse.io/acme/jobs/1' })))
    expect(label).toBe(`boards.greenhouse.io — ${UNTITLED_ROLE}`)
  })
})
