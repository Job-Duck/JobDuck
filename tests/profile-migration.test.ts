import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { runDoctor } from '../src/cli/commands/doctor'
import type { Db } from '../src/engine/db/client'
import {
  LEGACY_PROFILE_BACKUP, LEGACY_PROFILE_FILE, importLegacyProfile, profileMigrationReport,
} from '../src/engine/db/profile-migration'
import { readProfile, writeProfileFields } from '../src/engine/db/profile-store'
import { runInit } from '../src/cli/commands/init'
import { startDashboard } from '../src/dashboard/server'
import { createServer } from '../src/mcp/server'
import { onboardingStatus } from '../src/engine/onboarding/status'
import { dbPath, ensureHome } from '../src/engine/common/paths'
import { binaryIdentity } from '../src/engine/common/binary'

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
const profileRowCount = () => (db.prepare("SELECT count(*) AS n FROM settings WHERE key LIKE 'profile.%'").get() as { n: number }).n
const MALFORMED_FRONT_MATTER = '+++\nname = \n+++\n\n# Summary\n\nStill here.\n'
const MIGRATION_MODULE = join(import.meta.dir, '..', 'src', 'engine', 'db', 'profile-migration.ts')
const CLIENT_MODULE = join(import.meta.dir, '..', 'src', 'engine', 'db', 'client.ts')
const HOLD_MS = 300
const PRIVATE_READ_ONLY_DIR = 0o500
const PRIVATE_DIR = 0o700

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

describe('an import that cannot finish', () => {
  test('a malformed profile.md is left in place, nothing is imported and the error is reported', () => {
    writeFileSync(legacyPath(), MALFORMED_FRONT_MATTER)
    const report = importLegacyProfile(db, box.home)!
    expect(report.error).toContain(legacyPath())
    expect(readFileSync(legacyPath(), 'utf8')).toBe(MALFORMED_FRONT_MATTER)
    expect(existsSync(backupPath())).toBe(false)
    expect(profileRowCount()).toBe(0)
    expect(onboardingStatus(db, box.home, box.workspace).profile_migration?.error).toBe(report.error)
  })

  test('a malformed profile.md does not stop jobduck mcp, dashboard or init, and doctor shows the error', async () => {
    writeFileSync(legacyPath(), MALFORMED_FRONT_MATTER)
    const jobduck = createServer({ home: box.home, workspace: box.workspace })
    await jobduck.close()
    const dashboard = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined })
    await dashboard.close()
    const init = await runInit({
      workspace: box.workspace, home: box.home, hosts: ['claude'], yes: true, isTTY: false, dashboard: false,
      userHome: box.userHome, pathEnv: '', out: () => undefined,
    })
    expect(init).toBe(0)
    const lines: string[] = []
    runDoctor({ workspace: box.workspace, userHome: box.userHome, pathEnv: '', out: (line) => lines.push(line) })
    const profileLine = lines.find((line) => line.includes(' profile: '))!
    expect(profileLine).not.toStartWith('ok  ')
    expect(profileLine).toContain(`could not import ${legacyPath()}`)
    expect(existsSync(legacyPath())).toBe(true)
  })

  test('an existing profile.md.bak is never overwritten', () => {
    writeFileSync(backupPath(), 'an older backup')
    writeFileSync(`${backupPath()}.1`, 'another older backup')
    placeLegacy()
    const original = readFileSync(legacyPath(), 'utf8')
    const report = importLegacyProfile(db, box.home)!
    expect(report.backup).toBe(`${backupPath()}.2`)
    expect(readFileSync(backupPath(), 'utf8')).toBe('an older backup')
    expect(readFileSync(`${backupPath()}.1`, 'utf8')).toBe('another older backup')
    expect(readFileSync(report.backup, 'utf8')).toBe(original)
    expect(profileMigrationReport(db)?.backup).toBe(report.backup)
  })

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'when the rename fails the data stays imported and the report says so',
    () => {
      placeLegacy()
      chmodSync(box.home, PRIVATE_READ_ONLY_DIR)
      let report
      try {
        report = importLegacyProfile(db, box.home)!
      } finally {
        chmodSync(box.home, PRIVATE_DIR)
      }
      expect(report.rename_error).toContain(legacyPath())
      expect(report.backup).toBe(legacyPath())
      expect(readProfile(db).profile.name).toBe('Robin Example')
      expect(existsSync(legacyPath())).toBe(true)
      expect(profileMigrationReport(db)?.rename_error).toBe(report.rename_error)
    },
  )

  test('two processes starting together import once with no error, renaming after the commit', async () => {
    placeLegacy()
    const child = `
      import { openDb } from ${JSON.stringify(CLIENT_MODULE)}
      import { importLegacyProfile } from ${JSON.stringify(MIGRATION_MODULE)}
      const [path, home] = process.argv.slice(-2)
      const db = openDb(path)
      console.log('ready')
      const report = importLegacyProfile(db, home)
      db.close()
      console.log(JSON.stringify({ imported: report !== undefined, report: report ?? null }))
    `
    db.exec('BEGIN IMMEDIATE')
    const children = [0, 1].map(() => Bun.spawn([process.execPath, '-e', child, dbPath(box.home), box.home], {
      stdout: 'pipe', stderr: 'pipe',
    }))
    await Bun.sleep(HOLD_MS)
    db.exec('COMMIT')
    const results = await Promise.all(children.map(async (proc) => {
      const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
      expect(stderr).toBe('')
      expect(code).toBe(0)
      return JSON.parse(stdout.trim().split('\n').at(-1)!) as { imported: boolean; report: { error?: string; rename_error?: string } | null }
    }))
    const imported = results.filter((result) => result.imported)
    expect(imported).toHaveLength(1)
    expect(imported[0]!.report?.error).toBeUndefined()
    expect(imported[0]!.report?.rename_error).toBeUndefined()
    expect(existsSync(legacyPath())).toBe(false)
    expect(existsSync(backupPath())).toBe(true)
    expect(existsSync(`${backupPath()}.1`)).toBe(false)
    expect(readProfile(db).profile.name).toBe('Robin Example')
  })
})

describe('template placeholders', () => {
  test('imported years_experience 0 and pay_floor 0 stay unanswered', () => {
    writeFileSync(legacyPath(), '+++\nname = "Sam Sample"\nyears_experience = 0\npay_floor = 0\n+++\n')
    const report = importLegacyProfile(db, box.home)!
    const { profile } = readProfile(db)
    expect(profile.name).toBe('Sam Sample')
    expect('years_experience' in profile).toBe(false)
    expect('pay_floor' in profile).toBe(false)
    expect(report.fields).toEqual(['name'])
    expect(report.invalid_fields).toEqual([])
  })

  test('a visa_transfer answer is never written, and a free-text start_date is named instead of failing the import', () => {
    writeFileSync(legacyPath(), '+++\nname = "Sam Sample"\nvisa_transfer = true\nstart_date = "Two weeks after an offer"\n+++\n')
    const report = importLegacyProfile(db, box.home)!
    expect(report.error).toBeUndefined()
    expect(report.unknown_keys).toEqual(['visa_transfer'])
    expect(report.invalid_fields.map((field) => field.key)).toEqual(['start_date'])
    expect(db.prepare("SELECT 1 FROM settings WHERE key = 'profile.visa_transfer'").get()).toBeNull()
    expect(readProfile(db).profile.name).toBe('Sam Sample')
  })

  test('a stored free-text start_date reads back as it is', () => {
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('profile.start_date', ?, '2026-12-08T00:00:00Z')")
      .run(JSON.stringify('Two weeks after an offer'))
    expect(readProfile(db).profile.start_date).toBe('Two weeks after an offer')
  })

  test('unknown keys and invalid values are named as kept in the backup', () => {
    placeLegacy()
    const report = importLegacyProfile(db, box.home)!
    expect(report.note).toBe(`Not imported: favorite_color, links.mastodon, relocation. They are kept in ${backupPath()}.`)
    expect(onboardingStatus(db, box.home, box.workspace).profile_migration?.note).toBe(report.note)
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

describe('a build that opens a store copy', () => {
  test('leaves profile.md unimported and unrenamed for the real store build, which still imports it', () => {
    placeLegacy()
    const legacy = readFileSync(legacyPath(), 'utf8')
    expect(importLegacyProfile(db, box.home, binaryIdentity('/bin/jobduck-feat-x', {}))).toBeUndefined()
    expect(readFileSync(legacyPath(), 'utf8')).toBe(legacy)
    expect(existsSync(backupPath())).toBe(false)
    expect(profileRowCount()).toBe(0)

    const report = importLegacyProfile(db, box.home, binaryIdentity('/bin/jobduck', {}))!
    expect(report.fields.length).toBeGreaterThan(0)
    expect(existsSync(legacyPath())).toBe(false)
    expect(existsSync(backupPath())).toBe(true)
  })
})
