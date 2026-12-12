import { homedir } from 'node:os'
import { basename, dirname, resolve } from 'node:path'
import { readStoredSettings } from '../settings/settings'
import { type Profile, PROFILE_SPECS } from '../profile/profile'
import { FIELD_GROUP, fieldValue, isAnswered, missingFields, type MissingField } from '../profile/profile-fields'
import type { Db } from '../db/client'
import { type ProfileMigrationReport, profileMigrationReport } from '../db/profile-migration'
import { readProfile } from '../db/profile-store'
import { listFacts } from '../db/profile-facts'
import { roleIndexOfFact } from '../cv/resume'
import { HOME_DIR, settingsPath } from '../common/paths'
import { type ManagedMerge, pendingMerges } from '../common/managed'
import { type PostingToRead, postingsToRead } from '../applications/manual'
import { type ImportCandidate, scanImports } from './ledger'

export const DASHBOARD_HINT = 'jobduck dashboard --background --view welcome'

export interface RoleWithoutFacts {
  company: string
  title: string
  start: string
  end: string
}

export interface OnboardingStatus {
  profile_empty: boolean
  pending_imports: ImportCandidate[]
  missing_fields: MissingField[]
  profile_migration: ProfileMigrationReport | null
  postings_to_read: PostingToRead[]
  roles_without_facts: RoleWithoutFacts[]
  skill_merges: ManagedMerge[]
  dashboard_hint: string
  workspace: string
}

export function workspaceOf(home: string, start = process.cwd(), userHome = homedir()): string {
  const holder = dirname(resolve(home))
  return basename(resolve(home)) === HOME_DIR && holder !== resolve(userHome) ? holder : resolve(start)
}

const IDENTITY_KEYS = ['name', 'email']
const BACKGROUND_GROUPS: readonly string[] = [FIELD_GROUP.background, FIELD_GROUP.writing]

const PROFILE_CONTENT_KEYS = PROFILE_SPECS
  .filter((field) => IDENTITY_KEYS.includes(field.key) || BACKGROUND_GROUPS.includes(field.group))
  .map((field) => field.key)

export function profileEmpty(profile: Profile): boolean {
  return PROFILE_CONTENT_KEYS.every((key) => !isAnswered(fieldValue(profile, key)))
}

/** The experience entries no accepted fact is placed under, by the same matching a CV uses to place its bullets. */
export function rolesWithoutFacts(db: Db, profile: Profile = readProfile(db).profile): RoleWithoutFacts[] {
  const roles = profile.experience
  const covered = new Set(listFacts(db, { status: 'accepted' }).map((fact) => roleIndexOfFact(fact, roles)))
  return roles.filter((_, index) => !covered.has(index))
    .map(({ company, title, start, end }) => ({ company, title, start, end }))
}

export function onboardingStatus(db: Db, home: string, workspace: string): OnboardingStatus {
  const { profile } = readProfile(db)
  return {
    profile_empty: profileEmpty(profile),
    pending_imports: scanImports(home, workspace).pending,
    missing_fields: missingFields(profile, readStoredSettings(settingsPath(home)).settings),
    profile_migration: profileMigrationReport(db) ?? null,
    postings_to_read: postingsToRead(db, workspace),
    roles_without_facts: rolesWithoutFacts(db, profile),
    skill_merges: pendingMerges(home),
    dashboard_hint: DASHBOARD_HINT,
    workspace,
  }
}

const postingLabel = (posting: PostingToRead) => {
  const where = [posting.job_description_path, posting.url].filter((value) => value !== null).join(' or ')
  const name = [posting.company, posting.title].filter((value) => value !== '').join(', ') || 'company and title not read yet'
  return `#${posting.application_id} ${name}${where === '' ? '' : ` (${where})`}`
}

function readingInstructions(postings: PostingToRead[]): string | undefined {
  if (postings.length === 0) return undefined
  return [
    `Job Duck: the user added ${postings.length === 1 ? 'an application' : `${postings.length} applications`} in the dashboard`,
    `whose posting no agent has read yet: ${postings.map(postingLabel).join('; ')}.`,
    'Read each job description PDF with your file tools, or open its URL in your browser, then call resolve_posting with',
    'its application_id and the text you read, proposing an empty company or title as fields with their quote.',
  ].join(' ')
}

function setupInstructions(status: OnboardingStatus): string | undefined {
  if (status.pending_imports.length > 0) {
    const files = status.pending_imports.map((file) => file.path).join(', ')
    return [
      `Job Duck: the user added files to import that no agent has imported yet: ${files}.`,
      'Before anything else, and without asking, import them now: read the setup skill (skills/jobduck-setup/SKILL.md in the Job Duck home)',
      'and follow its Step 2 for these files, then call mark_imported with their paths so no agent imports them again.',
      'Then tell the user what changed in their profile and ask them to review it: jobduck dashboard --view profile.',
    ].join(' ')
  }
  if (status.profile_empty) {
    return [
      'Job Duck: the user\'s profile is empty and nothing is waiting to be imported.',
      `Point them to onboarding in the dashboard (${status.dashboard_hint}),`,
      'or to drop a resume or LinkedIn PDF in inbox/, which any agent opened in this folder then imports automatically.',
    ].join(' ')
  }
  return undefined
}

function mergeInstructions(merges: ManagedMerge[]): string | undefined {
  if (merges.length === 0) return undefined
  return [
    `Job Duck: a new build changed ${merges.length === 1 ? 'a file' : `${merges.length} files`} the user customized: ${merges.map((merge) => merge.path).join(', ')}.`,
    'For each entry in get_onboarding_status skill_merges, read base, current and new, start from new and re-apply each user change',
    '(base to current) that still fits it, tell the user about any change you dropped, write the file with your file tools,',
    'then call mark_skill_merged with its path.',
  ].join(' ')
}

export function serverInstructions(status: OnboardingStatus): string | undefined {
  const parts = [setupInstructions(status), readingInstructions(status.postings_to_read), mergeInstructions(status.skill_merges)]
    .filter((part): part is string => part !== undefined)
  return parts.length === 0 ? undefined : parts.join('\n\n')
}
