import { existsSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'smol-toml'
import { type BinaryIdentity, binaryIdentity, opensStoreCopy } from '../common/binary'
import { PROFILE_SPECS, storedFieldSchema } from '../profile/profile'
import { type FieldColumn, type FieldSpec, fieldValue, isAnswered } from '../profile/profile-fields'
import { type Db, nowIso, one, transaction } from './client'
import { hasProfileRows, putSetting, writeProfileFields } from './profile-store'

export const LEGACY_PROFILE_FILE = 'profile.md'
export const LEGACY_PROFILE_BACKUP = `${LEGACY_PROFILE_FILE}.bak`
export const PROFILE_MIGRATION_KEY = 'profile_migration'

const VERBATIM_FIELD = 'summary'

const SECTION_FIELDS: Readonly<Record<string, string>> = {
  'summary': 'summary',
  'experience': 'experience',
  'projects': 'projects',
  'education': 'education',
  'skills': 'skills',
  'writing style': 'writing_style',
  'facts never to change': 'fixed_facts',
}

const TEMPLATE_PLACEHOLDERS: Readonly<Record<string, string>> = {
  'summary': 'Two or three sentences on who you are and what you want next.',
  'experience': 'One entry per role: title, employer, location, dates, and the results you are proud of, with real numbers.',
  'projects': 'Independent or side projects: what it is, the stack, and a measurable outcome.',
  'education': 'Degree, institution, dates.',
  'writing style': 'How cover letters and free-text answers should sound: tone, length, words to avoid.',
  'facts never to change': 'Titles, dates, numbers and names the agent must copy exactly and never reword.',
}

export interface InvalidField {
  key: string
  error: string
}

export interface ProfileMigrationReport {
  from: string
  backup: string
  fields: string[]
  unknown_keys: string[]
  invalid_fields: InvalidField[]
  kept_verbatim: string[]
  migrated_at: string
  error?: string
  rename_error?: string
  note?: string
}

interface Section {
  title: string
  content: string
}

const FRONT_MATTER = /^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+\r?\n?([\s\S]*)$/
const HEADING = /^# (.+?)\s*$/
const ENTRY_HEADING = /^## (.+?)\s*$/
const FENCE = /^\s*(```|~~~)/
const BULLET = /^\s*[-*] (.*)$/
const BLANK_LINES = /\n\s*\n/

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function splitFrontMatter(text: string): { raw: Record<string, unknown>; body: string } {
  const match = FRONT_MATTER.exec(text)
  if (!match) return { raw: {}, body: text }
  return { raw: parse(match[1] ?? '') as Record<string, unknown>, body: match[2] ?? '' }
}

function splitSections(body: string): { preamble: string; sections: Section[] } {
  const preamble: string[] = []
  const sections: { title: string; lines: string[] }[] = []
  let fenced = false
  for (const line of body.split(/\r?\n/)) {
    if (FENCE.test(line)) fenced = !fenced
    const heading = fenced ? null : HEADING.exec(line)
    if (heading) sections.push({ title: heading[1]!, lines: [] })
    else (sections.at(-1)?.lines ?? preamble).push(line)
  }
  return {
    preamble: preamble.join('\n').trim(),
    sections: sections.map(({ title, lines }) => ({ title, content: lines.join('\n').trim() })),
  }
}

function unknownKeys(raw: Record<string, unknown>, prefix = ''): string[] {
  const known = new Set(PROFILE_SPECS.map((field) => field.key))
  return Object.entries(raw).flatMap(([key, value]) => {
    const path = `${prefix}${key}`
    if (known.has(path)) return []
    if (isTable(value) && PROFILE_SPECS.some((field) => field.key.startsWith(`${path}.`))) return unknownKeys(value, `${path}.`)
    return [path]
  })
}

const bulletText = (line: string) => BULLET.exec(line)?.[1]?.trim()

function listItems(content: string): string[] {
  return content.split(/\r?\n/).map((line) => bulletText(line) ?? line.trim()).filter((line) => line !== '')
}

function entryBlocks(content: string): { heading?: string; lines: string[] }[] {
  const lines = content.split(/\r?\n/)
  if (lines.some((line) => ENTRY_HEADING.test(line))) {
    const blocks: { heading?: string; lines: string[] }[] = []
    for (const line of lines) {
      const heading = ENTRY_HEADING.exec(line)
      if (heading) blocks.push({ heading: heading[1]!, lines: [] })
      else if (blocks.length === 0) blocks.push({ lines: [line] })
      else blocks.at(-1)!.lines.push(line)
    }
    return blocks
  }
  return content.split(BLANK_LINES).map((block) => ({ lines: block.split(/\r?\n/) }))
}

function toRecords(field: FieldSpec, content: string): { records: Record<string, unknown>[]; verbatim: boolean } {
  const columns: readonly FieldColumn[] = field.columns ?? []
  const first = columns.find((column) => column.type !== 'strings')!
  const bullets = columns.find((column) => column.key === 'bullets')
  let verbatim = false
  const records = entryBlocks(content).flatMap(({ heading, lines }) => {
    const text: string[] = heading === undefined ? [] : [heading]
    const items: string[] = []
    for (const line of lines.map((entry) => entry.trimEnd()).filter((entry) => entry.trim() !== '')) {
      const item = bulletText(line)
      if (item !== undefined && bullets) items.push(item)
      else text.push(line.trim())
    }
    if (text.length === 0 && items.length === 0) return []
    if (text.length > 1 || (!bullets && items.length > 0)) verbatim = true
    const record: Record<string, unknown> = { [first.key]: text.join('\n') }
    if (bullets) record[bullets.key] = items
    return [record]
  })
  return { records, verbatim }
}

function sectionValue(field: FieldSpec, content: string): { value: unknown; verbatim: boolean } {
  if (field.type === 'records') {
    const { records, verbatim } = toRecords(field, content)
    return { value: records, verbatim }
  }
  if (field.type === 'strings') return { value: listItems(content), verbatim: false }
  return { value: content, verbatim: false }
}

const isPlaceholder = (section: Section) => TEMPLATE_PLACEHOLDERS[section.title.toLowerCase()] === section.content

const TEMPLATE_PLACEHOLDER_VALUES: Readonly<Record<string, unknown>> = {
  years_experience: 0,
  pay_floor: 0,
}

const isPlaceholderValue = (key: string, value: unknown) =>
  key in TEMPLATE_PLACEHOLDER_VALUES && TEMPLATE_PLACEHOLDER_VALUES[key] === value

export function convertLegacyProfile(text: string): {
  fields: Record<string, unknown>
  report: Pick<ProfileMigrationReport, 'fields' | 'unknown_keys' | 'invalid_fields' | 'kept_verbatim'>
} {
  const { raw, body } = splitFrontMatter(text)
  const values = new Map<string, unknown>()
  const invalid: InvalidField[] = []
  const keep = (field: FieldSpec, value: unknown) => {
    const parsed = storedFieldSchema(field).safeParse(value)
    if (parsed.success) values.set(field.key, parsed.data)
    else invalid.push({ key: field.key, error: parsed.error.issues[0]?.message ?? 'invalid value' })
  }
  for (const field of PROFILE_SPECS) {
    const value = fieldValue(raw, field.key)
    if (isAnswered(value) && !isPlaceholderValue(field.key, value)) keep(field, value)
  }

  const { preamble, sections } = splitSections(body)
  const verbatimText: string[] = preamble === '' ? [] : [preamble]
  const keptVerbatim: string[] = preamble === '' ? [] : ['(text before the first heading)']
  for (const section of sections) {
    if (section.content === '' || isPlaceholder(section)) continue
    const key = SECTION_FIELDS[section.title.toLowerCase()]
    const field = PROFILE_SPECS.find((spec) => spec.key === key)
    if (field === undefined) {
      verbatimText.push(`# ${section.title}\n\n${section.content}`)
      keptVerbatim.push(section.title)
      continue
    }
    const { value, verbatim } = sectionValue(field, section.content)
    if (verbatim) keptVerbatim.push(section.title)
    if (field.key === VERBATIM_FIELD) verbatimText.unshift(String(value))
    else keep(field, value)
  }
  if (verbatimText.length > 0) values.set(VERBATIM_FIELD, verbatimText.join('\n\n'))

  const fields: Record<string, unknown> = {}
  for (const [key, value] of values) {
    const parts = key.split('.')
    let node = fields
    for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>
    node[parts.at(-1)!] = value
  }
  return {
    fields,
    report: {
      fields: PROFILE_SPECS.map((field) => field.key).filter((key) => values.has(key)),
      unknown_keys: unknownKeys(raw),
      invalid_fields: invalid,
      kept_verbatim: keptVerbatim,
    },
  }
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)

const isMissingFile = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'

function freeBackupPath(home: string): string {
  const first = join(home, LEGACY_PROFILE_BACKUP)
  if (!existsSync(first)) return first
  for (let suffix = 1; ; suffix += 1) {
    const candidate = `${first}.${suffix}`
    if (!existsSync(candidate)) return candidate
  }
}

function withNote(report: ProfileMigrationReport): ProfileMigrationReport {
  const notImported = [...report.unknown_keys, ...report.invalid_fields.map((field) => field.key)]
  const note = notImported.length === 0 ? undefined : `Not imported: ${notImported.join(', ')}. They are kept in ${report.backup}.`
  return { ...report, note }
}

function failureReport(from: string, error: unknown): ProfileMigrationReport {
  return {
    from, backup: from, fields: [], unknown_keys: [], invalid_fields: [], kept_verbatim: [], migrated_at: nowIso(),
    error: `${errorMessage(error)}; ${from} was left in place and nothing was imported. Fix it and restart Job Duck.`,
  }
}

function saveReport(db: Db, report: ProfileMigrationReport): ProfileMigrationReport {
  putSetting(db, PROFILE_MIGRATION_KEY, JSON.stringify(report))
  return report
}

function importInTransaction(db: Db, home: string, from: string): ProfileMigrationReport | undefined {
  if (hasProfileRows(db)) return undefined
  let text: string
  try {
    text = readFileSync(from, 'utf8')
  } catch (error) {
    if (isMissingFile(error)) return undefined
    throw error
  }
  let converted: ReturnType<typeof convertLegacyProfile>
  try {
    converted = convertLegacyProfile(text)
  } catch (error) {
    return saveReport(db, failureReport(from, error))
  }
  writeProfileFields(db, { fields: converted.fields })
  const report = { from, backup: freeBackupPath(home), ...converted.report, migrated_at: nowIso() }
  return saveReport(db, withNote(report))
}

function moveToBackup(db: Db, home: string, report: ProfileMigrationReport): ProfileMigrationReport {
  const backup = freeBackupPath(home)
  let moved: ProfileMigrationReport
  try {
    renameSync(report.from, backup)
    moved = withNote({ ...report, backup })
  } catch (error) {
    moved = withNote({
      ...report, backup: report.from,
      rename_error: `${errorMessage(error)}; the profile was imported but ${report.from} could not be renamed`,
    })
  }
  if (moved.backup === report.backup && moved.rename_error === undefined) return moved
  try {
    return saveReport(db, moved)
  } catch {
    return moved
  }
}

/** Only the build that opens the real store consumes profile.md; a store copy leaves it for that build. */
export function importLegacyProfile(
  db: Db, home: string, identity: BinaryIdentity = binaryIdentity(),
): ProfileMigrationReport | undefined {
  if (opensStoreCopy(identity)) return undefined
  const from = join(home, LEGACY_PROFILE_FILE)
  if (!existsSync(from)) return undefined
  let report: ProfileMigrationReport | undefined
  try {
    report = transaction(db, () => importInTransaction(db, home, from))
  } catch (error) {
    const failed = failureReport(from, error)
    try {
      return saveReport(db, failed)
    } catch {
      return failed
    }
  }
  if (report === undefined || report.error !== undefined) return report
  return moveToBackup(db, home, report)
}

export function profileMigrationReport(db: Db): ProfileMigrationReport | undefined {
  const row = one<{ value: string }>(db.prepare('SELECT value FROM settings WHERE key = ?'), PROFILE_MIGRATION_KEY)
  return row === undefined ? undefined : JSON.parse(row.value) as ProfileMigrationReport
}

export function takeProfileMigrationReport(db: Db): ProfileMigrationReport | undefined {
  return transaction(db, () => {
    const report = profileMigrationReport(db)
    db.prepare('DELETE FROM settings WHERE key = ?').run(PROFILE_MIGRATION_KEY)
    return report
  })
}
