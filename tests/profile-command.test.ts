import { afterEach, beforeEach, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { runProfileExport, runProfileImport } from '../src/cli/commands/profile'
import type { Db } from '../src/engine/db/client'
import { answeredProfile, readProfile, writeProfileFields } from '../src/engine/db/profile-store'
import { ensureHome } from '../src/engine/common/paths'

const CLI = join(import.meta.dir, '..', 'src', 'cli', 'index.ts')

const ANSWERED = {
  name: 'Robin Example',
  email: 'robin@example.com',
  links: { github: 'https://github.com/robin-example' },
  sponsorship_required: false,
  pay_floor: 0,
  years_experience: 6,
  work_modes: ['remote'],
  summary: 'Builds data tools.',
  experience: [{ title: 'Data Engineer', company: 'Example Corp', location: '', start: '2021', end: '2024', bullets: ['Cut ingest time by half.'] }],
  projects: [{ name: 'Tiny Queue', description: 'A job queue.', stack: ['Go'], bullets: [] }],
  fixed_facts: ['Data Engineer at Example Corp, 2021-2024'],
  job_sites: [{ url: 'https://jobs.example.com/search', note: '' }],
}

let box: Sandbox
let db: Db
let lines: string[]
let errors: string[]

beforeEach(() => {
  box = sandbox()
  ensureHome(box.home)
  db = migratedDb(box.home)
  lines = []
  errors = []
})

afterEach(() => {
  db.close()
  box.cleanup()
})

const io = () => ({ home: box.home, out: (line: string) => lines.push(line), err: (line: string) => errors.push(line) })
const file = (name: string) => join(box.root, name)

test('export prints every answered field as JSON and leaves unanswered fields out', () => {
  writeProfileFields(db, { fields: ANSWERED })
  expect(runProfileExport(io())).toBe(0)
  const exported = JSON.parse(lines.join('\n'))
  expect(exported).toEqual(ANSWERED)
  expect('us_person' in exported).toBe(false)
  expect('match_strictness' in exported).toBe(false)
})

test('export --out then import into an empty profile round-trips every answered field', () => {
  writeProfileFields(db, { fields: ANSWERED })
  const path = file('profile.json')
  expect(runProfileExport({ ...io(), file: path })).toBe(0)
  expect(lines).toEqual([`wrote ${Object.keys(ANSWERED).length} field(s) to ${path}`])
  if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)

  const other = sandbox()
  try {
    ensureHome(other.home)
    lines = []
    expect(runProfileImport({ ...io(), home: other.home, file: path })).toBe(0)
    expect(lines[0]).toStartWith('imported 12 field(s): name, email')
    const imported = migratedDb(other.home)
    try {
      expect(answeredProfile(imported)).toEqual(ANSWERED)
    } finally {
      imported.close()
    }
  } finally {
    other.cleanup()
  }
})

test('import rejects an invalid file without writing anything', () => {
  writeProfileFields(db, { fields: { name: 'Sam Sample' } })
  const before = readProfile(db)
  const cases: [string, RegExp][] = [
    [JSON.stringify({ name: 'Robin Example', relocation: 'maybe' }), /relocation/],
    [JSON.stringify({ name: 'Robin Example', nickname: 'Rob' }), /nickname/],
    [JSON.stringify({ experience: [{ company: 'No Title Inc' }] }), /experience/],
    [JSON.stringify(['name']), /JSON object/],
    ['{not json', /not valid JSON/],
  ]
  for (const [text, error] of cases) {
    errors = []
    writeFileSync(file('bad.json'), text)
    expect(runProfileImport({ ...io(), file: file('bad.json') })).toBe(1)
    expect(errors.join('\n')).toMatch(error)
  }
  expect(runProfileImport({ ...io(), file: file('missing.json') })).toBe(1)
  expect(readProfile(db)).toEqual(before)
})

test('the jobduck CLI registers profile export and import', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [CLI, 'profile', ...args], {
    env: { ...process.env, JOBDUCK_HOME: box.home, HOME: box.userHome, USERPROFILE: box.userHome }, encoding: 'utf8',
  })
  writeFileSync(file('in.json'), JSON.stringify({ summary: 'Builds data tools.' }))
  const imported = run('import', file('in.json'))
  expect(imported.status).toBe(0)
  expect(imported.stdout).toContain('imported 1 field(s): summary')
  const exported = run('export')
  expect(exported.status).toBe(0)
  expect(JSON.parse(exported.stdout)).toEqual({ summary: 'Builds data tools.' })
})
