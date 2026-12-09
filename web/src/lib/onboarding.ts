import type { OnboardingStatus } from './types'

export type BannerPage = 'profile' | 'applications'
export type BannerKind = 'empty'

export interface Banner {
  kind: BannerKind
  title: string
  body: string
}

export const AGENTS = 'Claude Code, Codex, Gemini'

export const listOf = (items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`

export function bannerFor(status: OnboardingStatus | null, page: BannerPage): Banner | null {
  if (!status) return null
  if (page === 'applications' && !status.profile_empty) return null
  if (status.pending_imports.length > 0 || !status.profile_empty) return null
  return {
    kind: 'empty',
    title: 'Your Profile Is Empty',
    body: `Every CV and application is written from your profile. Upload a resume and any agent you open in ${status.workspace} (${AGENTS}) fills it in for you.`,
  }
}

export const LINKEDIN_STEPS = [
  'On your own LinkedIn profile, choose More, then Save to PDF.',
  'Upload that PDF here with Upload A Resume, or put it in the inbox/ folder of your workspace.',
  'Open any agent in your workspace; it imports the file automatically.',
] as const

export const dismissKey = (kind: BannerKind) => `onboarding-banner-dismissed:${kind}`

export const PENDING_IMPORT_POLL_MS = 5_000
export const PENDING_IMPORT_TITLE = 'Your Resume Is Waiting For Your Agent'
export const PENDING_IMPORT_BODY = 'Your profile opens for editing once your agent has imported these files:'
export const OPEN_AGENT_HINT = 'Open your agent (Claude Code, Codex or Gemini CLI) in this folder and it imports them automatically.'

export interface PendingImport {
  files: string[]
  workspace: string
}

/** The files the agent has yet to import, which keep the Profile page locked; null once nothing is pending. */
export function pendingImport(status: OnboardingStatus | null): PendingImport | null {
  if (!status || status.pending_imports.length === 0) return null
  return { files: status.pending_imports.map((file) => file.name), workspace: status.workspace }
}
