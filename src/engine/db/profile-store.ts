import { RevisionConflict, parseOrExplain, revisionOf } from '../common/files'
import { PROFILE_SPECS, Profile, ProfileUpdate, storedFieldSchema } from '../profile/profile'
import { fieldValue } from '../profile/profile-fields'
import { type Db, nowIso, transaction } from './client'
import { type BlockVersion, recordBlockVersions } from './profile-block-versions'
import { acceptProfileSkillNames } from './profile-skills'

export const PROFILE_KEY_PREFIX = 'profile.'

const PROFILE_ERROR_PREFIX = 'profile field'
const SKILLS_FIELD = 'skills'
const PROFILE_CHANGED ='the profile changed since it was loaded; reload to see the latest version'

export interface StoredProfile {
  profile: Profile
  revision: string
}

interface SettingRow {
  key: string
  value: string
}

export function putSetting(db: Db, key: string, value: string): void {
  db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .run(key, value, nowIso())
}

const rowKey = (fieldKey: string) => `${PROFILE_KEY_PREFIX}${fieldKey}`

function profileRows(db: Db): SettingRow[] {
  return db.prepare("SELECT key, value FROM settings WHERE substr(key, 1, ?) = ? ORDER BY key")
    .all(PROFILE_KEY_PREFIX.length, PROFILE_KEY_PREFIX) as SettingRow[]
}

function setPath(target: Record<string, unknown>, key: string, value: unknown): void {
  const parts = key.split('.')
  let node = target
  for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>
  node[parts.at(-1)!] = value
}

const revisionOfRows = (rows: SettingRow[]) => revisionOf(rows.map((row) => `${row.key}\0${row.value}`).join('\n'))

export function hasProfileRows(db: Db): boolean {
  return profileRows(db).length > 0
}

export function profileRevision(db: Db): string {
  return revisionOfRows(profileRows(db))
}

export function answeredProfile(db: Db): Record<string, unknown> {
  const stored = new Map(profileRows(db).map((row) => [row.key, row.value]))
  const answered: Record<string, unknown> = {}
  for (const field of PROFILE_SPECS) {
    const text = stored.get(rowKey(field.key))
    if (text === undefined) continue
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      throw new Error(`${PROFILE_ERROR_PREFIX} ${field.key}: stored value is not JSON`)
    }
    setPath(answered, field.key, parseOrExplain(storedFieldSchema(field), value, `${PROFILE_ERROR_PREFIX} ${field.key}`))
  }
  return answered
}

export function readProfile(db: Db): StoredProfile {
  return { profile: Profile.parse(answeredProfile(db)), revision: profileRevision(db) }
}

export function changedFieldKeys(fields: Record<string, unknown>): string[] {
  return PROFILE_SPECS.filter((field) => fieldValue(fields, field.key) !== undefined).map((field) => field.key)
}

const isGroup = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function mergeGroups(current: Record<string, unknown>, changes: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...current }
  for (const [key, value] of Object.entries(changes)) {
    const existing = merged[key]
    merged[key] = isGroup(existing) && isGroup(value) ? { ...existing, ...value } : value
  }
  return merged
}

export interface ProfileWrite {
  fields: Record<string, unknown>
  revision?: string
}

export function writeProfileFields(db: Db, { fields, revision }: ProfileWrite): StoredProfile {
  return transaction(db, () => {
    if (revision !== undefined && revision !== profileRevision(db)) throw new RevisionConflict(PROFILE_CHANGED)
    const changes = parseOrExplain(ProfileUpdate, fields, PROFILE_ERROR_PREFIX)
    const merged = parseOrExplain(Profile, mergeGroups(answeredProfile(db), changes), PROFILE_ERROR_PREFIX)
    const changedKeys = changedFieldKeys(changes)
    for (const key of changedKeys) putSetting(db, rowKey(key), JSON.stringify(fieldValue(merged, key)))
    const stored = readProfile(db)
    if (changedKeys.includes(SKILLS_FIELD)) acceptProfileSkillNames(db, stored.profile.skills)
    recordBlockVersions(db, stored.profile)
    return stored
  })
}

/** Saves a version of every block whose stored content has no matching latest version yet. */
export function ensureBlockVersions(db: Db): BlockVersion[] {
  return recordBlockVersions(db, readProfile(db).profile)
}
