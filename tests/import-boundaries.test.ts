import { describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ESLint } from 'eslint'

interface ImportBoundaryConfig {
  IMPORT_BOUNDARIES: { part: string, folder: string, forbidden: string[], allowed?: string[] }[]
  VENDOR_FOLDERS: string[]
  WEB_SCHEMA_IMPORTS: string[]
}

const ESLINT_CONFIG = '../eslint.config.js'
const { IMPORT_BOUNDARIES, VENDOR_FOLDERS, WEB_SCHEMA_IMPORTS }: ImportBoundaryConfig = await import(ESLINT_CONFIG)

const ROOT = resolve(import.meta.dir, '..')
const RULE = 'no-restricted-imports'
const eslint = new ESLint({ cwd: ROOT })

async function restrictedMessages(filePath: string, specifier: string) {
  const [result] = await eslint.lintText(`import { value } from '${specifier}'\nexport { value }\n`, { filePath: join(ROOT, filePath) })
  return result!.messages.filter((message) => message.ruleId === RULE)
}

async function expectRefused(filePath: string, specifier: string) {
  const messages = await restrictedMessages(filePath, specifier)
  expect(messages.map((message) => message.message)).toEqual([expect.stringContaining('STRUCTURE.md section 3')])
}

async function expectAllowed(filePath: string, specifier: string) {
  expect(await restrictedMessages(filePath, specifier)).toEqual([])
}

const vendorName = (folder: string) => folder.slice(folder.lastIndexOf('/') + 1)
const [firstVendor, secondVendor] = VENDOR_FOLDERS.map(vendorName)

test('the vendor folders are read from src/adapters/ and leave out the shared folder', () => {
  const folders = readdirSync(join(ROOT, 'src', 'adapters'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'common')
    .map((entry) => `src/adapters/${entry.name}`)
  expect([...VENDOR_FOLDERS].sort()).toEqual(folders.sort())
  expect(VENDOR_FOLDERS.length).toBeGreaterThan(1)
})

describe('engine/', () => {
  const file = 'src/engine/db/sample.ts'
  for (const specifier of ['../../adapters/registry', '../../mcp/server', '../../cli/index', '../../dashboard/server', '../../../web/src/lib/api']) {
    test(`refuses ${specifier}`, () => expectRefused(file, specifier))
  }
  test('refuses an adapters import from a file directly in engine/', () => expectRefused('src/engine/sample.ts', '../adapters/registry'))
  for (const specifier of ['./client', '../common/paths', '../adapters/sample']) {
    test(`allows ${specifier}`, () => expectAllowed(file, specifier))
  }
})

describe('mcp/ and dashboard/', () => {
  for (const specifier of ['../adapters/registry', '../cli/index', '../dashboard/server', '../../web/src/lib/api']) {
    test(`mcp refuses ${specifier}`, () => expectRefused('src/mcp/sample.ts', specifier))
  }
  for (const specifier of ['../adapters/registry', '../cli/index', '../mcp/server', '../../web/src/lib/api']) {
    test(`dashboard refuses ${specifier}`, () => expectRefused('src/dashboard/sample.ts', specifier))
  }
  test('mcp allows engine/', () => expectAllowed('src/mcp/sample.ts', '../engine/db/client'))
  test('dashboard allows engine/', () => expectAllowed('src/dashboard/sample.ts', '../engine/db/client'))
})

describe('a vendor folder', () => {
  const file = `src/adapters/${firstVendor}/index.ts`
  test('refuses another vendor folder', () => expectRefused(file, `../${secondVendor}`))
  test('refuses another vendor folder from a nested file', () => expectRefused(`src/adapters/${firstVendor}/nested/sample.ts`, `../../${secondVendor}/index`))
  test('refuses the registry', () => expectRefused(file, '../registry'))
  for (const specifier of ['./sample', '../common/diff', '../host-adapter', '../headless', '../../engine/common/paths']) {
    test(`allows ${specifier}`, () => expectAllowed(file, specifier))
  }
})

describe('cli/', () => {
  const file = 'src/cli/commands/sample.ts'
  test('refuses a vendor folder', () => expectRefused(file, `../../adapters/${firstVendor}`))
  test('refuses a file inside a vendor folder', () => expectRefused('src/cli/index.ts', `../adapters/${secondVendor}/index`))
  for (const specifier of ['../../adapters/registry', '../../adapters/common/skills', '../../adapters/host-adapter', '../../adapters/headless', '../../mcp/server', '../../dashboard/server', '../../engine/db/client']) {
    test(`allows ${specifier}`, () => expectAllowed(file, specifier))
  }
})

describe('web/', () => {
  test('names exactly the two engine schema files it may import', () => {
    expect([...WEB_SCHEMA_IMPORTS].sort()).toEqual(['src/engine/posting/fields', 'src/engine/profile/profile-fields'])
  })
  for (const schema of WEB_SCHEMA_IMPORTS) {
    test(`allows ${schema}`, () => expectAllowed('web/src/lib/sample.ts', `../../../${schema}`))
  }
  for (const specifier of ['../../../src/engine/db/client', '../../../src/engine/posting/fields-extra', '../../../src/dashboard/server', '../../../src']) {
    test(`refuses ${specifier}`, () => expectRefused('web/src/lib/sample.ts', specifier))
  }
  test('refuses src/ from a deeper file', () => expectRefused('web/src/views/profile/sample.tsx', '../../../../src/engine/db/client'))
  test('refuses src/ from web/ itself', () => expectRefused('web/vite.config.ts', '../src/cli/index'))
  for (const [file, specifier] of [
    ['web/src/lib/sample.ts', '@/lib/utils'],
    ['web/src/lib/sample.ts', './wizard'],
    ['web/src/lib/sample.ts', '../views/profile/profile-view'],
    ['web/src/views/profile/sample.tsx', '../../../src/lib/utils'],
    ['web/vite.config.ts', './src/main'],
  ] as const) {
    test(`${file} allows ${specifier}`, () => expectAllowed(file, specifier))
  }
})

test('tests/, scripts/ and test-sites/ stay unrestricted', async () => {
  await expectAllowed('tests/sample.test.ts', `../src/adapters/${firstVendor}`)
  await expectAllowed('scripts/sample.ts', '../src/adapters/registry')
  await expectAllowed('test-sites/engine/sample.ts', '../../src/dashboard/server')
})

test('every source file of every part is covered by its import boundary', async () => {
  const uncovered: string[] = []
  for (const { folder } of IMPORT_BOUNDARIES) {
    const files = readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.parentPath.includes('node_modules'))
      .map((entry) => join(entry.parentPath, entry.name))
    for (const file of files) {
      if (await eslint.isPathIgnored(file)) continue
      const config = await eslint.calculateConfigForFile(file)
      if (config.rules?.[RULE] === undefined) uncovered.push(file)
    }
  }
  expect(uncovered).toEqual([])
})

test('the lint rule keeps the other rules on for every part', async () => {
  for (const { folder } of IMPORT_BOUNDARIES) {
    const config = await eslint.calculateConfigForFile(join(ROOT, folder, 'sample.ts'))
    expect(config.rules['no-magic-numbers'][0]).toBe(2)
    expect(config.rules['sonarjs/no-duplicate-string'][0]).toBe(2)
  }
})
