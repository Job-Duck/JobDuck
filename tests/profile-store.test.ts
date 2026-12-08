import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { RevisionConflict } from '../src/engine/common/files'
import { Permissions, writePermissions } from '../src/engine/permissions/permissions'
import { PROFILE_SPECS } from '../src/engine/profile/profile'
import { FIELD_TYPES } from '../src/engine/profile/profile-fields'
import { type ApiResponse, handleApi } from '../src/dashboard/api'
import type { Db } from '../src/engine/db/client'
import {
  PROFILE_KEY_PREFIX, answeredProfile, hasProfileRows, profileRevision, readProfile, writeProfileFields,
} from '../src/engine/db/profile-store'
import { onboardingStatus } from '../src/engine/onboarding/status'
import { ensureHome, permissionsPath } from '../src/engine/common/paths'

const NO_DEFAULT_KEYS = PROFILE_SPECS.filter((field) => field.default === undefined).map((field) => field.key)
const SECTION_KEYS = ['summary', 'experience', 'projects', 'education', 'skills', 'writing_style', 'fixed_facts']
const SRC_DIR = join(import.meta.dir, '..', 'src')
const MIGRATION_MODULE = join(SRC_DIR, 'engine', 'db', 'profile-migration.ts')
const LEGACY_FILE_NAME = 'profile.md'

let box: Sandbox
let db: Db

beforeEach(() => {
  box = sandbox()
  ensureHome(box.home)
  db = migratedDb(box.home)
})

afterEach(() => {
  db.close()
  box.cleanup()
})

const rows = () => db.prepare('SELECT key, value FROM settings ORDER BY key').all() as { key: string; value: string }[]

const api = (method: string, body?: unknown): ApiResponse =>
  handleApi({ db, home: box.home, workspace: box.workspace }, { method, path: '/api/profile', query: new URLSearchParams(), body })

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return path.endsWith('.ts') ? [path] : []
  })
}

describe('storage', () => {
  test('a fresh database holds no profile rows and every no-default field is absent', () => {
    expect(hasProfileRows(db)).toBe(false)
    const { profile } = readProfile(db)
    for (const key of NO_DEFAULT_KEYS) expect(key in profile).toBe(false)
    expect(profile.match_strictness).toBe('balanced')
    expect(profile.experience).toEqual([])
  })

  test('each written field is one settings row under profile.<key> holding its JSON', () => {
    writeProfileFields(db, { fields: { name: 'Robin Example', links: { github: 'https://github.com/robin-example' }, sponsorship_required: false } })
    expect(rows()).toEqual([
      { key: `${PROFILE_KEY_PREFIX}links.github`, value: '"https://github.com/robin-example"' },
      { key: `${PROFILE_KEY_PREFIX}name`, value: '"Robin Example"' },
      { key: `${PROFILE_KEY_PREFIX}sponsorship_required`, value: 'false' },
    ])
    expect(answeredProfile(db)).toEqual({ name: 'Robin Example', links: { github: 'https://github.com/robin-example' }, sponsorship_required: false })
  })

  test('us_work_authorized is a boolean field that saves, reloads and refuses a non-boolean', () => {
    expect('us_work_authorized' in readProfile(db).profile).toBe(false)
    for (const answer of [true, false]) {
      writeProfileFields(db, { fields: { us_work_authorized: answer } })
      expect(readProfile(db).profile.us_work_authorized).toBe(answer)
    }
    expect(() => writeProfileFields(db, { fields: { us_work_authorized: 'yes' } })).toThrow()
  })

  test('a write sets only the given fields, merges links key by key and replaces lists whole', () => {
    writeProfileFields(db, { fields: { links: { linkedin: 'https://www.linkedin.com/in/robin-example' }, skills: ['Go', 'SQL'] } })
    const { profile } = writeProfileFields(db, { fields: { links: { github: 'https://github.com/robin-example' }, skills: ['Rust'] } })
    expect(profile.links).toEqual({ linkedin: 'https://www.linkedin.com/in/robin-example', github: 'https://github.com/robin-example', portfolio: '' })
    expect(profile.skills).toEqual(['Rust'])
    expect(profile.relocation).toBeUndefined()
  })

  test('the former markdown sections are typed fields', () => {
    const { profile } = writeProfileFields(db, {
      fields: {
        summary: 'Builds data tools.',
        experience: [{ title: 'Data Engineer', company: 'Example Corp', bullets: ['Cut ingest time by half.'] }],
        projects: [{ name: 'Tiny Queue', stack: ['Go'], bullets: ['Handles 10k jobs a second.'] }],
        education: [{ degree: 'BSc Computer Science', institution: 'Example University' }],
        skills: ['Go'],
        writing_style: 'Plain and short.',
        fixed_facts: ['Data Engineer at Example Corp, 2021-2024'],
      },
    })
    expect(profile.experience).toEqual([
      { title: 'Data Engineer', company: 'Example Corp', location: '', start: '', end: '', bullets: ['Cut ingest time by half.'] },
    ])
    expect(profile.projects).toEqual([{ name: 'Tiny Queue', description: '', stack: ['Go'], bullets: ['Handles 10k jobs a second.'] }])
    expect(profile.education).toEqual([{ degree: 'BSc Computer Science', institution: 'Example University', start: '', end: '' }])
    expect(Object.keys(answeredProfile(db)).sort()).toEqual([...SECTION_KEYS].sort())
    for (const key of SECTION_KEYS) expect(FIELD_TYPES).toContain(PROFILE_SPECS.find((field) => field.key === key)!.type)
  })

  test('a stale revision, an unknown key or an invalid value is rejected and nothing is written', () => {
    writeProfileFields(db, { fields: { name: 'Robin Example' } })
    const before = rows()
    const revision = profileRevision(db)
    expect(() => writeProfileFields(db, { fields: { name: 'x' }, revision: 'stale' })).toThrow(RevisionConflict)
    expect(() => writeProfileFields(db, { fields: { nickname: 'x' } })).toThrow(/nickname/)
    expect(() => writeProfileFields(db, { fields: { relocation: 'maybe' } })).toThrow(/relocation/)
    expect(() => writeProfileFields(db, { fields: { name: 'y', years_experience: -1 } })).toThrow(/years_experience/)
    expect(() => writeProfileFields(db, { fields: { experience: [{ company: 'No Title Inc' }] } })).toThrow(/experience/)
    expect(() => writeProfileFields(db, { fields: { projects: [{ name: 'x', stack: 'Go' }] } })).toThrow(/projects/)
    for (const url of ['not a url', 'ftp://jobs.example.com', 'javascript:alert(1)']) {
      expect(() => writeProfileFields(db, { fields: { job_sites: [{ url }] } })).toThrow(/job_sites/)
    }
    expect(rows()).toEqual(before)
    expect(profileRevision(db)).toBe(revision)
  })

  test('the revision changes with every write and a current revision is accepted', () => {
    const first = profileRevision(db)
    const { revision } = writeProfileFields(db, { fields: { name: 'Robin Example' }, revision: first })
    expect(revision).not.toBe(first)
    expect(writeProfileFields(db, { fields: { email: 'robin@example.com' }, revision }).profile.email).toBe('robin@example.com')
  })

  test('a stored row that fails the schema is reported on read', () => {
    db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run(`${PROFILE_KEY_PREFIX}us_person`, '"yes"', 'now')
    expect(() => readProfile(db)).toThrow(/us_person/)
  })

  test('match_strictness defaults to balanced and accepts only its options', () => {
    for (const value of ['strict', 'stretch'] as const) {
      expect(writeProfileFields(db, { fields: { match_strictness: value } }).profile.match_strictness).toBe(value)
    }
    expect(() => writeProfileFields(db, { fields: { match_strictness: 'loose' } })).toThrow(/match_strictness/)
  })

  test('no source file outside the migration module names the old profile file', () => {
    const readers = sourceFiles(SRC_DIR)
      .filter((path) => path !== MIGRATION_MODULE && readFileSync(path, 'utf8').includes(LEGACY_FILE_NAME))
    expect(readers).toEqual([])
  })
})

describe('missing fields and onboarding', () => {
  const modulesOn = (...on: string[]) => Permissions.parse({ modules: Object.fromEntries(on.map((name) => [name, true])) })

  test('missing_fields drops a field once it is written and profile_empty follows the stored fields', () => {
    writePermissions(modulesOn('find'), undefined, permissionsPath(box.home))
    const before = onboardingStatus(db, box.home, box.workspace)
    expect(before.profile_empty).toBe(true)
    expect(before.missing_fields.map((field) => field.key)).toContain('years_experience')
    expect(before.profile_migration).toBeNull()
    writeProfileFields(db, { fields: { years_experience: 4, target_titles: ['Data Engineer'] } })
    const after = onboardingStatus(db, box.home, box.workspace)
    expect(after.missing_fields.map((field) => field.key)).not.toContain('years_experience')
    expect(after.profile_empty).toBe(true)
    writeProfileFields(db, { fields: { experience: [{ title: 'Data Engineer' }] } })
    expect(onboardingStatus(db, box.home, box.workspace).profile_empty).toBe(false)
  })
})

describe('GET and PUT /api/profile', () => {
  test('GET returns fields, missing_fields and revision from the database', () => {
    writeProfileFields(db, { fields: { name: 'Robin Example' } })
    const response = api('GET')
    expect(response.status).toBe(200)
    const body = response.body as { fields: Record<string, unknown>; missing_fields: unknown[]; revision: string }
    expect(Object.keys(body).sort()).toEqual(['fields', 'missing_fields', 'revision'])
    expect(body.fields.name).toBe('Robin Example')
    expect('years_experience' in body.fields).toBe(false)
    expect(body.revision).toBe(profileRevision(db))
  })

  test('PUT writes validated fields and rejects stale revisions and invalid values', () => {
    const { revision } = api('GET').body as { revision: string }
    const saved = api('PUT', { fields: { summary: 'Builds data tools.', sponsorship_required: true }, revision })
    expect(saved.status).toBe(200)
    expect((saved.body as { fields: { summary: string } }).fields.summary).toBe('Builds data tools.')
    expect(api('PUT', { fields: { name: 'x' }, revision }).status).toBe(409)
    expect(api('PUT', { fields: { relocation: 'maybe' } }).status).toBe(400)
    expect(api('PUT', { fields: { experience: 'ten years' } }).status).toBe(400)
    expect(api('PUT', { front_matter: { name: 'x' } }).status).toBe(400)
    expect(readProfile(db).profile.summary).toBe('Builds data tools.')
  })
})
