import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { type Db, openDb } from '../src/engine/db/client'
import { dbPath } from '../src/engine/common/paths'
import { loadMigrations, migrate } from '../src/engine/db/migrate'
import { putSetting, writeProfileFields } from '../src/engine/db/profile-store'
import {
  getSkill, listSkills, proposeSkills, SKILL_IMPORT_PENDING_KEY, SkillKeyConflict, updateSkill,
} from '../src/engine/db/profile-skills'
import { createCv, getCvDetail } from '../src/engine/db/cvs'
import { skillKey } from '../src/engine/profile/profile-skill-schema'
import { buildResume } from '../src/engine/cv/resume'

let box: Sandbox
beforeEach(() => { box = sandbox() })
afterEach(() => box.cleanup())

const NOW = '2026-01-02T03:04:05.000Z'

function version15Store(): Db {
  mkdirSync(box.home, { recursive: true })
  const db = openDb(dbPath(box.home))
  migrate(db, loadMigrations().filter((m) => m.version <= 15))
  putSetting(db, 'profile.skills', JSON.stringify(['SQL', 'Node.js', 'node js', 'Python', '  ']))
  db.prepare(`INSERT INTO profile_block_versions (block, version, content, sha256, created_at)
    VALUES ('skills', 1, '{"skills":["SQL"]}', 'x', ?)`).run(NOW)
  db.prepare(`INSERT INTO profile_facts (company, project, category, action, basis, status, created_at, updated_at)
    VALUES ('Acme', 'Pipelines', 'action', 'Built pipelines.', 'stated', 'accepted', ?, ?)`).run(NOW, NOW)
  db.prepare(`INSERT INTO profile_fact_revisions (fact_id, revision, project, category, action, basis, created_at)
    VALUES (1, 1, 'Pipelines', 'action', 'Built pipelines.', 'stated', ?)`).run(NOW)
  db.prepare("INSERT INTO cvs (id, kind, created_at) VALUES (5, 'original', ?)").run(NOW)
  db.prepare("INSERT INTO cv_parts (cv_id, position, block, block_version) VALUES (5, 1, 'skills', 1)").run()
  db.prepare("INSERT INTO cv_parts (cv_id, position, block, fact_revision_id) VALUES (5, 2, 'experience', 1)").run()
  db.prepare('INSERT INTO cv_seals (cv_id, sealed_at) VALUES (5, ?)').run(NOW)
  return db
}

const cvPartTriggers = (db: Db) =>
  db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'cv_parts' ORDER BY name").all()

describe('migration 016', () => {
  test('keeps every cv_parts row, its immutability and its seal rule, with a null skill_revision_id', () => {
    const db = version15Store()
    const before = db.prepare('SELECT * FROM cv_parts ORDER BY cv_id, position').all() as Record<string, unknown>[]
    const triggersBefore = cvPartTriggers(db)
    expect(triggersBefore).toHaveLength(3)
    expect(migrate(db)).toEqual([16, 17])
    expect(db.prepare('SELECT * FROM cv_parts ORDER BY cv_id, position').all())
      .toEqual(before.map((row) => ({ ...row, skill_revision_id: null })))
    expect(cvPartTriggers(db)).toEqual(triggersBefore)
    expect(() => db.prepare('UPDATE cv_parts SET position = 9 WHERE cv_id = 5').run()).toThrow(/never changes/)
    expect(() => db.prepare('DELETE FROM cv_parts WHERE cv_id = 5').run()).toThrow(/never changes/)
    expect(() => db.prepare("INSERT INTO cv_parts (cv_id, position, block, block_version) VALUES (5, 3, 'skills', 1)").run())
      .toThrow(/never changes/)
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
    db.close()
  })

  test('a part holds exactly one of a block version, a fact revision or a skill revision, and a skill only in skills', () => {
    const db = version15Store()
    migrate(db)
    db.prepare("INSERT INTO cvs (id, kind, created_at) VALUES (6, 'original', ?)").run(NOW)
    const skillRevision = listSkills(db)[0]!.revision_id
    const insert = (position: number, block: string, blockVersion: number | null, fact: number | null, skill: number | null) =>
      db.prepare(`INSERT INTO cv_parts (cv_id, position, block, block_version, fact_revision_id, skill_revision_id)
        VALUES (6, ?, ?, ?, ?, ?)`).run(position, block, blockVersion, fact, skill)
    expect(() => insert(1, 'skills', null, null, null)).toThrow(/CHECK/)
    expect(() => insert(1, 'skills', 1, null, skillRevision)).toThrow(/CHECK/)
    expect(() => insert(1, 'experience', null, 1, skillRevision)).toThrow(/CHECK/)
    expect(() => insert(1, 'experience', null, null, skillRevision)).toThrow(/CHECK/)
    expect(() => insert(1, 'skills', null, null, 999)).toThrow(/FOREIGN KEY/)
    insert(1, 'skills', null, null, skillRevision)
    insert(2, 'experience', null, 1, null)
    insert(3, 'skills', 1, null, null)
    expect(() => db.prepare('UPDATE profile_skill_revisions SET name = ?').run('x')).toThrow(/append-only/)
    expect(() => db.prepare('DELETE FROM profile_skill_revisions').run()).toThrow(/append-only/)
    db.close()
  })

  test("imports the profile's skills as accepted with revision 1, once", () => {
    const db = version15Store()
    migrate(db)
    const skills = listSkills(db)
    expect(skills.map(({ name, key, category, source, status, level }) => ({ name, key, category, source, status, level }))).toEqual([
      { name: 'SQL', key: 'sql', category: 'Other', source: 'profile', status: 'accepted', level: null },
      { name: 'Node.js', key: 'nodejs', category: 'Other', source: 'profile', status: 'accepted', level: null },
      { name: 'Python', key: 'python', category: 'Other', source: 'profile', status: 'accepted', level: null },
    ])
    expect(db.prepare('SELECT skill_id, revision, name FROM profile_skill_revisions ORDER BY id').all()).toEqual([
      { skill_id: 1, revision: 1, name: 'SQL' }, { skill_id: 2, revision: 1, name: 'Node.js' }, { skill_id: 3, revision: 1, name: 'Python' },
    ])
    expect(db.prepare('SELECT 1 FROM settings WHERE key = ?').get(SKILL_IMPORT_PENDING_KEY)).toBeNull()
    putSetting(db, 'profile.skills', JSON.stringify(['SQL', 'Go']))
    expect(migrate(db)).toEqual([])
    expect(listSkills(db)).toEqual(skills)
    db.close()
  })

  test('a fresh store has no skills and nothing left pending', () => {
    const db = migratedDb(box.home)
    expect(listSkills(db)).toEqual([])
    expect(db.prepare('SELECT 1 FROM settings WHERE key = ?').get(SKILL_IMPORT_PENDING_KEY)).toBeNull()
    db.close()
  })
})

describe('skillKey', () => {
  test('one key for the spellings of one skill', () => {
    expect(new Set(['Node.js', 'node js', 'NodeJS', '  NODE-JS '].map(skillKey))).toEqual(new Set(['nodejs']))
    expect(skillKey('Golang')).toBe(skillKey('Go'))
    expect(skillKey('K8s')).toBe(skillKey('Kubernetes'))
    expect(skillKey('Postgres')).toBe(skillKey('PostgreSQL'))
  })

  test('symbols that carry meaning keep skills apart', () => {
    const keys = ['C', 'C++', 'C#', '.NET', 'F#'].map(skillKey)
    expect(new Set(keys).size).toBe(keys.length)
    expect(skillKey('ASP.NET')).toBe('aspdotnet')
    expect(skillKey('---')).toBe('')
  })
})

describe('the skills data layer', () => {
  let db: Db
  beforeEach(() => { db = migratedDb(box.home) })
  afterEach(() => db.close())

  test('proposeSkills dedups by key, never re-proposes accepted or rejected keys, and updates proposed ones', () => {
    const first = proposeSkills(db, {
      target_title: 'Data Engineer',
      skills: [
        { name: 'Node.js', category: 'Languages', market_share: 0.4 },
        { name: 'node js', category: 'Languages', market_share: 0.3 },
        { name: 'Spark', category: 'Data', market_share: 0.6 },
        { name: 'Airflow', category: 'Tools', market_share: 0.5 },
      ],
    })
    expect(first.added.map((skill) => [skill.name, skill.status, skill.source, skill.market_share]))
      .toEqual([['Node.js', 'proposed', 'market', 0.4], ['Spark', 'proposed', 'market', 0.6], ['Airflow', 'proposed', 'market', 0.5]])
    expect(first.skipped).toEqual([{ name: 'node js', key: 'nodejs', reason: 'duplicate', id: first.added[0]!.id }])
    const [node, spark, airflow] = first.added
    updateSkill(db, node!.id, { status: 'accepted' })
    updateSkill(db, spark!.id, { status: 'rejected' })

    const second = proposeSkills(db, {
      target_title: 'ML Engineer',
      skills: [
        { name: 'NodeJS', category: 'Tools', market_share: 0.9 },
        { name: 'spark', category: 'Data', market_share: 0.9 },
        { name: 'AIRFLOW', category: 'Tools', market_share: 0.2 },
      ],
    })
    expect(second.added).toEqual([])
    expect(second.skipped).toEqual([
      { name: 'NodeJS', key: 'nodejs', reason: 'accepted', id: node!.id },
      { name: 'spark', key: 'spark', reason: 'rejected', id: spark!.id },
    ])
    expect(second.updated).toEqual([expect.objectContaining({ id: airflow!.id, name: 'Airflow', market_share: 0.2, target_title: 'ML Engineer' })])
    expect(getSkill(db, node!.id)).toMatchObject({ category: 'Languages', market_share: 0.4, status: 'accepted' })
    expect(listSkills(db)).toHaveLength(3)
  })

  test('proposeSkills refuses an unknown category, a share outside 0 to 1 or an empty name, saving nothing', () => {
    const propose = (skill: Record<string, unknown>) =>
      proposeSkills(db, { target_title: 'X', skills: [{ name: 'Go', category: 'Languages', market_share: 0.1 }, skill] as never })
    expect(() => propose({ name: 'Rust', category: 'Spells', market_share: 0.1 })).toThrow(/category/)
    expect(() => propose({ name: 'Rust', category: 'Languages', market_share: 1.5 })).toThrow(/market_share/)
    expect(() => propose({ name: '...', category: 'Languages', market_share: 0.1 })).toThrow(/name/)
    expect(listSkills(db)).toEqual([])
  })

  test('a new name, category or level appends a revision; a status change does not', () => {
    const [skill] = proposeSkills(db, { target_title: 'X', skills: [{ name: 'Pandas', category: 'Data', market_share: 0.3 }] }).added
    const accepted = updateSkill(db, skill!.id, { status: 'accepted' })
    expect(accepted.revision_id).toBe(skill!.revision_id)
    const leveled = updateSkill(db, skill!.id, { level: 'expert' })
    expect(leveled.revision_id).not.toBe(skill!.revision_id)
    const renamed = updateSkill(db, skill!.id, { name: 'pandas (Python)', category: 'ML & AI' })
    expect(renamed).toMatchObject({ key: 'pandaspython', category: 'ML & AI', level: 'expert' })
    expect(updateSkill(db, skill!.id, { level: 'expert' }).revision_id).toBe(renamed.revision_id)
    expect(updateSkill(db, skill!.id, { level: null }).level).toBeNull()
    expect(db.prepare('SELECT revision, name, category, level FROM profile_skill_revisions WHERE skill_id = ? ORDER BY revision')
      .all(skill!.id)).toEqual([
      { revision: 1, name: 'Pandas', category: 'Data', level: null },
      { revision: 2, name: 'Pandas', category: 'Data', level: 'expert' },
      { revision: 3, name: 'pandas (Python)', category: 'ML & AI', level: 'expert' },
      { revision: 4, name: 'pandas (Python)', category: 'ML & AI', level: null },
    ])
  })

  test('updateSkill refuses a name another skill already has, an unknown id and a bad level', () => {
    const [go, rust] = proposeSkills(db, { target_title: 'X', skills: [
      { name: 'Go', category: 'Languages', market_share: 0.1 }, { name: 'Rust', category: 'Languages', market_share: 0.1 },
    ] }).added
    expect(() => updateSkill(db, rust!.id, { name: 'golang' })).toThrow(SkillKeyConflict)
    expect(() => updateSkill(db, 999, { status: 'accepted' })).toThrow(/skill 999 not found/)
    expect(() => updateSkill(db, go!.id, { level: 'guru' as never })).toThrow(/level/)
  })
})

describe('CVs with skill parts', () => {
  let db: Db
  beforeEach(() => {
    db = migratedDb(box.home)
    writeProfileFields(db, { fields: { name: '<your name>', skills: ['SQL', 'Python'] } })
  })
  afterEach(() => db.close())

  const propose = () => proposeSkills(db, { target_title: 'Data Engineer', skills: [
    { name: 'Spark', category: 'Data', market_share: 0.6 },
    { name: 'Go', category: 'Languages', market_share: 0.3 },
    { name: 'dbt', category: 'Data', market_share: 0.4 },
  ] }).added

  test('createCv takes accepted skills only and the Skills section groups them by category in part order', () => {
    const [spark, go, dbt] = propose()
    expect(() => createCv(db, { kind: 'tailored', parts: [{ skill_revision_id: spark!.revision_id }] }))
      .toThrow(/is proposed; only accepted skills/)
    updateSkill(db, dbt!.id, { status: 'rejected' })
    expect(() => createCv(db, { kind: 'tailored', parts: [{ skill_revision_id: dbt!.revision_id }] })).toThrow(/is rejected/)
    expect(() => createCv(db, { kind: 'tailored', parts: [{ skill_revision_id: 999 }] })).toThrow(/skill revision 999 not found/)
    for (const skill of [spark!, go!, dbt!]) updateSkill(db, skill.id, { status: 'accepted' })

    const { cv } = createCv(db, { kind: 'tailored', parts: [
      { block: 'contact' }, { skill_revision_id: spark!.revision_id }, { block: 'skills' },
      { skill_revision_id: go!.revision_id }, { skill_revision_id: dbt!.revision_id },
    ] })
    const detail = getCvDetail(db, cv.id)!
    expect(detail.parts.map((part) => part.skill_revision_id)).toEqual([null, spark!.revision_id, null, go!.revision_id, dbt!.revision_id])
    expect(detail.resume.sections).toEqual([{
      type: 'skills', category: 'Skills', groups: [{ label: 'Data', items: 'Spark, dbt' }, { label: 'Languages', items: 'Go' }],
    }])
    expect(createCv(db, { kind: 'tailored', parts: [
      { block: 'contact' }, { skill_revision_id: spark!.revision_id }, { block: 'skills' },
      { skill_revision_id: go!.revision_id }, { skill_revision_id: dbt!.revision_id },
    ] })).toEqual({ cv, reused: true })
  })

  test('a saved CV keeps its skills after a skill is edited or rejected', () => {
    const [spark, go] = propose()
    for (const skill of [spark!, go!]) updateSkill(db, skill.id, { status: 'accepted' })
    const { cv } = createCv(db, { kind: 'tailored', parts: [{ skill_revision_id: spark!.revision_id }, { skill_revision_id: go!.revision_id }] })
    const before = getCvDetail(db, cv.id)!.resume
    updateSkill(db, spark!.id, { name: 'Apache Spark', category: 'Cloud & Infra', level: 'expert' })
    updateSkill(db, go!.id, { status: 'rejected' })
    expect(getCvDetail(db, cv.id)!.resume).toEqual(before)
    expect(before.sections[0]!.groups).toEqual([{ label: 'Data', items: 'Spark' }, { label: 'Languages', items: 'Go' }])
  })

  test('a CV with no skill parts keeps the skills block version', () => {
    const { cv } = createCv(db, { kind: 'original', parts: [{ block: 'skills' }] })
    expect(getCvDetail(db, cv.id)!.resume.sections).toEqual([
      { type: 'skills', category: 'Skills', groups: [{ label: 'Skills', items: 'SQL, Python' }] },
    ])
  })
})

describe('buildResume with skill parts', () => {
  test('places the grouped Skills section where its first skill part sits, and skill parts never feed the header', () => {
    const resume = buildResume([
      { block: 'summary', version: 1, content: { summary: 'Builds data systems.' } },
      { block: 'skills', skill_revision_id: 1, skill: { name: 'Python', category: 'Languages', level: null } },
      { block: 'education', version: 1, content: { education: [] } },
      { block: 'skills', skill_revision_id: 2, skill: { name: 'Airflow', category: 'Tools', level: 'expert' } },
      { block: 'skills', skill_revision_id: 3, skill: { name: 'SQL', category: 'Languages', level: 'proficient' } },
    ])
    expect(resume.header.summary).toBe('Builds data systems.')
    expect(resume.sections.map((section) => section.type)).toEqual(['skills', 'education'])
    expect(resume.sections[0]!.groups).toEqual([{ label: 'Languages', items: 'Python, SQL' }, { label: 'Tools', items: 'Airflow' }])
  })
})
