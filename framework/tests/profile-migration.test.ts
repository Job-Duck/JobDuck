import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { runDoctor } from '../src/commands/doctor'
import type { Db } from '../src/db/client'
import {
  LEGACY_PROFILE_BACKUP, LEGACY_PROFILE_FILE, importLegacyProfile, profileMigrationReport,
} from '../src/db/profile-migration'
import { readProfile, writeProfileFields } from '../src/db/profile-store'
import { createServer } from '../src/mcp/server'
import { onboardingStatus } from '../src/onboarding/status'
import { ensureHome } from '../src/paths'

const FIXTURE = join(import.meta.dir, 'fixtures', 'legacy-profile', LEGACY_PROFILE_FILE)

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

const legacyPath = () => join(box.home, LEGACY_PROFILE_FILE)
const backupPath = () => join(box.home, LEGACY_PROFILE_BACKUP)
const placeLegacy = () => copyFileSync(FIXTURE, legacyPath())
const settingsRows = () => db.prepare('SELECT key, value FROM settings ORDER BY key').all()

describe('importing an old profile.md', () => {
  test('front matter fields land in the database and the no-default answers keep their values', () => {
    placeLegacy()
    const report = importLegacyProfile(db, box.home)!
    const { profile } = readProfile(db)
    expect(profile).toMatchObject({
      name: 'Robin Example', email: 'robin@example.com', location: 'Springfield, US', work_authorization: 'Citizen',
      sponsorship_required: false, years_experience: 6, target_titles: ['Data Engineer'], work_modes: ['remote'],
      countries: ['US'], pay_floor: 120000, currency: 'USD',
      links: { linkedin: '', github: 'https://github.com/robin-example', portfolio: '' },
      job_sites: [{ url: 'https://jobs.example.com/search', note: 'remote only' }],
    })
    expect('us_person' in profile).toBe(false)
    expect(report.fields).toEqual(expect.arrayContaining(['name', 'links.github', 'job_sites', 'years_experience']))
    expect(report.fields).not.toContain('phone')
  })

  test('unknown keys and invalid values are reported, not dropped silently', () => {
    placeLegacy()
    const report = importLegacyProfile(db, box.home)!
    expect(report.unknown_keys).toEqual(['favorite_color', 'links.mastodon'])
    expect(report.invalid_fields.map((field) => field.key)).toEqual(['relocation'])
    expect('relocation' in readProfile(db).profile).toBe(false)
    expect(readFileSync(backupPath(), 'utf8')).toContain('favorite_color = "teal"')
  })

  test('sections become typed fields, the placeholder is skipped and nothing else is dropped', () => {
    placeLegacy()
    const report = importLegacyProfile(db, box.home)!
    const { profile } = readProfile(db)
    expect(profile.summary).toBe([
      'Data engineer who likes boring, reliable pipelines.',
      '# Publications\n\nA short paper on queue fairness, Example Workshop 2022.',
    ].join('\n\n'))
    expect(profile.experience).toEqual([
      {
        title: 'Senior Data Engineer, Example Corp', company: '', location: '', start: '', end: '',
        bullets: ['Cut nightly ingest time from 4 hours to 50 minutes.', 'Led a team of three.'],
      },
      {
        title: 'Data Engineer, Sample Labs\nSpringfield, 2018-2021', company: '', location: '', start: '', end: '',
        bullets: ['Built the first event warehouse.'],
      },
    ])
    expect(profile.projects).toEqual([
      { name: 'Tiny Queue', description: '', stack: [], bullets: ['Handles 10k jobs a second.'] },
      { name: 'Sketchbook\nA note-taking app for whiteboard photos.', description: '', stack: [], bullets: [] },
    ])
    expect(profile.education).toEqual([])
    expect(profile.skills).toEqual(['Go', 'SQL', 'Airflow'])
    expect(profile.writing_style).toBe('Plain, short, no buzzwords.')
    expect(profile.fixed_facts).toEqual(['Senior Data Engineer at Example Corp, 2021-2024', '4 hours to 50 minutes'])
    expect(report.kept_verbatim).toEqual(['Experience', 'Projects', 'Publications'])
    expect(report.fields).toEqual(expect.arrayContaining(['summary', 'experience', 'projects', 'skills', 'writing_style', 'fixed_facts']))
    expect(report.fields).not.toContain('education')
  })

  test('the file becomes profile.md.bak and a second open does nothing', () => {
    placeLegacy()
    const original = readFileSync(legacyPath(), 'utf8')
    expect(importLegacyProfile(db, box.home)).toBeDefined()
    expect(existsSync(legacyPath())).toBe(false)
    expect(readFileSync(backupPath(), 'utf8')).toBe(original)
    const rows = settingsRows()
    expect(importLegacyProfile(db, box.home)).toBeUndefined()
    placeLegacy()
    expect(importLegacyProfile(db, box.home)).toBeUndefined()
    expect(existsSync(legacyPath())).toBe(true)
    expect(settingsRows()).toEqual(rows)
  })

  test('a database that already holds profile rows is never overwritten by a profile.md', () => {
    writeProfileFields(db, { fields: { name: 'Sam Sample' } })
    placeLegacy()
    expect(importLegacyProfile(db, box.home)).toBeUndefined()
    expect(readProfile(db).profile.name).toBe('Sam Sample')
    expect(existsSync(legacyPath())).toBe(true)
  })

  test('a profile.md with no front matter keeps its text in summary', () => {
    writeFileSync(legacyPath(), 'Just a paragraph about me.\n')
    const report = importLegacyProfile(db, box.home)!
    expect(readProfile(db).profile.summary).toBe('Just a paragraph about me.')
    expect(report.kept_verbatim).toEqual(['(text before the first heading)'])
  })
})

describe('the migration report', () => {
  test('get_onboarding_status shows profile_migration once; doctor prints it', async () => {
    placeLegacy()
    const lines: string[] = []
    expect(runDoctor({ workspace: box.workspace, userHome: box.userHome, pathEnv: '', out: (line) => lines.push(line) })).toBe(1)
    const profileLine = lines.find((line) => line.includes(' profile: '))!
    expect(profileLine).toStartWith('ok  ')
    expect(profileLine).toContain(`imported ${legacyPath()}`)
    expect(profileLine).toContain('unknown keys favorite_color, links.mastodon')
    expect(profileLine).toContain('kept verbatim Experience, Projects, Publications')
    expect(onboardingStatus(db, box.home, box.workspace).profile_migration?.from).toBe(legacyPath())

    const jobduck = createServer({ home: box.home, workspace: box.workspace })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'jobduck-test', version: '0.0.0' })
    await Promise.all([jobduck.server.connect(serverTransport), client.connect(clientTransport)])
    const status = async () => {
      const result = await client.callTool({ name: 'get_onboarding_status', arguments: {} }) as { content: { text: string }[] }
      return JSON.parse(result.content[0]!.text) as { profile_migration: { fields: string[] } | null }
    }
    try {
      expect((await status()).profile_migration?.fields).toContain('name')
      expect((await status()).profile_migration).toBeNull()
    } finally {
      await client.close()
      await jobduck.close()
    }
    expect(profileMigrationReport(db)).toBeUndefined()
  })

  test('the MCP server imports the file on start', async () => {
    placeLegacy()
    const jobduck = createServer({ home: box.home, workspace: box.workspace })
    try {
      expect(existsSync(backupPath())).toBe(true)
      expect(readProfile(db).profile.name).toBe('Robin Example')
    } finally {
      await jobduck.close()
    }
  })
})
