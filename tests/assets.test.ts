import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { DASHBOARD, DASHBOARD_FILES } from '../src/dashboard/assets'
import { MIGRATIONS, SKILLS, TEMPLATES } from '../src/engine/common/assets'

const root = join(import.meta.dir, '..')
const filesIn = (dir: string) => readdirSync(join(root, dir)).sort()
const read = (dir: string, name: string) => readFileSync(join(root, dir, name), 'utf8')

test('every file in every skill folder on disk is embedded byte-identical', () => {
  const folders = filesIn('prompts/skills')
  expect(Object.keys(SKILLS).sort()).toEqual(folders)
  for (const folder of folders) {
    const dir = join('prompts/skills', folder)
    const files = readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(join(root, dir), join(entry.parentPath, entry.name)).split(sep).join('/'))
      .sort()
    expect(files).toContain('SKILL.md')
    expect(Object.keys(SKILLS[folder]!).sort()).toEqual(files)
    for (const file of files) expect(SKILLS[folder]![file]).toBe(read(dir, file))
  }
})

test('every template on disk is embedded byte-identical', () => {
  const sources = ['templates', 'prompts/rules'].flatMap((dir) => filesIn(dir).map((name) => ({ dir, name })))
  expect(Object.keys(TEMPLATES).sort()).toEqual(sources.map((source) => source.name).sort())
  for (const { dir, name } of sources) expect(TEMPLATES[name]).toBe(read(dir, name))
})

test('every migration on disk is embedded byte-identical and in order', () => {
  const names = filesIn('src/engine/db/migrations')
  expect(MIGRATIONS.map((m) => m.name)).toEqual(names)
  for (const migration of MIGRATIONS) expect(migration.sql).toBe(read('src/engine/db/migrations', migration.name))
})

test('every dashboard file on disk is embedded byte-identical', () => {
  const names = filesIn('src/dashboard/public')
  const isBinary = (file: string) => /\.(woff2|ico|png)$/.test(file)
  const text = names.filter((file) => !isBinary(file))
  const binary = names.filter(isBinary)
  expect(Object.keys(DASHBOARD).sort()).toEqual(text)
  for (const file of text) expect(DASHBOARD[file]).toBe(read('src/dashboard/public', file))
  expect(Object.keys(DASHBOARD_FILES).sort()).toEqual(binary)
  for (const file of binary) {
    expect(readFileSync(DASHBOARD_FILES[file]!).equals(readFileSync(join(root, 'src/dashboard/public', file)))).toBe(true)
  }
})
