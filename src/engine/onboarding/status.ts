import { homedir } from 'node:os'
import { basename, dirname, resolve } from 'node:path'
import { readStoredPermissions } from '../permissions/permissions'
import { type Profile, PROFILE_SPECS } from '../profile/profile'
import { FIELD_GROUP, fieldValue, isAnswered, missingFields, type MissingField } from '../profile/profile-fields'
import type { Db } from '../db/client'
import { type ProfileMigrationReport, profileMigrationReport } from '../db/profile-migration'
import { readProfile } from '../db/profile-store'
import { HOME_DIR, permissionsPath } from '../common/paths'
import { type ImportCandidate, scanImports } from './ledger'

export const DASHBOARD_HINT = 'jobduck dashboard --background --view welcome'

export interface OnboardingStatus {
  profile_empty: boolean
  pending_imports: ImportCandidate[]
  missing_fields: MissingField[]
  profile_migration: ProfileMigrationReport | null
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

export function onboardingStatus(db: Db, home: string, workspace: string): OnboardingStatus {
  const { profile } = readProfile(db)
  return {
    profile_empty: profileEmpty(profile),
    pending_imports: scanImports(home, workspace).pending,
    missing_fields: missingFields(profile, readStoredPermissions(permissionsPath(home)).permissions),
    profile_migration: profileMigrationReport(db) ?? null,
    dashboard_hint: DASHBOARD_HINT,
    workspace,
  }
}

export function serverInstructions(status: OnboardingStatus): string | undefined {
  if (status.pending_imports.length > 0) {
    const files = status.pending_imports.map((file) => file.path).join(', ')
    return [
      `Job Duck: the user added files to import that no agent has imported yet: ${files}.`,
      'Before anything else, and without asking, import them now: read the setup skill (skills/setup.md in the Job Duck home)',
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
