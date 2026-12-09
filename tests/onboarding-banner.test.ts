import { expect, test } from 'bun:test'
import {
  bannerFor, LINKEDIN_STEPS, OPEN_AGENT_HINT, PENDING_IMPORT_BODY, PENDING_IMPORT_POLL_MS, PENDING_IMPORT_TITLE, pendingImport,
} from '../web/src/lib/onboarding'
import type { OnboardingStatus } from '../web/src/lib/types'

const status = (overrides: Partial<OnboardingStatus> = {}): OnboardingStatus => ({
  profile_empty: false,
  pending_imports: [],
  dashboard_hint: 'jobduck dashboard --background --view welcome',
  workspace: '/work/JobDuck',
  ...overrides,
})

const pending = [{ path: 'inbox/resume.pdf', name: 'resume.pdf', sha256: 'a'.repeat(64) }]

test('an empty profile with nothing pending shows the empty banner on Profile and Applications', () => {
  for (const page of ['profile', 'applications'] as const) {
    const banner = bannerFor(status({ profile_empty: true }), page)
    expect(banner?.kind).toBe('empty')
    expect(banner?.title).toBe('Your Profile Is Empty')
  }
})

test('pending files show no banner on either page, since the Profile modal covers them', () => {
  for (const profileEmpty of [true, false]) {
    for (const page of ['profile', 'applications'] as const) {
      expect(bannerFor(status({ profile_empty: profileEmpty, pending_imports: pending }), page)).toBeNull()
    }
  }
})

test('pendingImport names every pending file and the workspace, and is null when nothing is pending', () => {
  const two = [...pending, { path: 'inbox/cv.docx', name: 'cv.docx', sha256: 'b'.repeat(64) }]
  expect(pendingImport(status({ pending_imports: two }))).toEqual({ files: ['resume.pdf', 'cv.docx'], workspace: '/work/JobDuck' })
  expect(pendingImport(status())).toBeNull()
  expect(pendingImport(null)).toBeNull()
})

test('the pending-import modal copy names the agents and polls every 5 seconds', () => {
  expect(PENDING_IMPORT_TITLE).toBe('Your Resume Is Waiting For Your Agent')
  expect(OPEN_AGENT_HINT).toBe('Open your agent (Claude Code, Codex or Gemini CLI) in this folder and it imports them automatically.')
  expect(PENDING_IMPORT_POLL_MS).toBe(5_000)
})

test('a filled profile with nothing pending shows no banner, nor does an unknown status', () => {
  expect(bannerFor(status(), 'profile')).toBeNull()
  expect(bannerFor(status(), 'applications')).toBeNull()
  expect(bannerFor(null, 'profile')).toBeNull()
})

test('no banner or LinkedIn step asks the user to type an import command', () => {
  const texts = [
    bannerFor(status({ profile_empty: true }), 'profile'),
  ].map((banner) => `${banner?.title} ${banner?.body}`)
  for (const text of [...texts, PENDING_IMPORT_BODY, OPEN_AGENT_HINT, ...LINKEDIN_STEPS]) expect(text).not.toMatch(/import my|say:/i)
})
