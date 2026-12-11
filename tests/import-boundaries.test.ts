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
const RULE = 'jobduck/import-boundaries'
const eslint = new ESLint({ cwd: ROOT })

const staticImport = (specifier: string) => `import { value } from '${specifier}'\nexport { value }\n`

async function sourceMessages(filePath: string, source: string) {
  const [result] = await eslint.lintText(source, { filePath: join(ROOT, filePath) })
  return result!.messages.filter((message) => message.ruleId === RULE)
}

const restrictedMessages = (filePath: string, specifier: string) => sourceMessages(filePath, staticImport(specifier))

async function expectSourceRefused(filePath: string, source: string) {
  const messages = await sourceMessages(filePath, source)
  expect(messages.map((message) => message.message)).toEqual([expect.stringContaining('STRUCTURE.md section 3')])
}

const expectRefused = (filePath: string, specifier: string) => expectSourceRefused(filePath, staticImport(specifier))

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

describe('every import form', () => {
  const file = 'src/engine/db/sample.ts'
  const target = '../../cli/index'
  for (const [form, source] of [
    ['a type-only import', `import type { Value } from '${target}'\nexport type { Value }\n`],
    ['a named re-export', `export { value } from '${target}'\n`],
    ['a star re-export', `export * from '${target}'\n`],
    ['a dynamic import()', `export const load = () => import('${target}')\n`],
    ['a require()', `export const loaded = require('${target}')\n`],
    ['an import = require()', `import loaded = require('${target}')\nexport { loaded }\n`],
  ] as const) {
    test(`refuses ${form}`, () => expectSourceRefused(file, source))
  }
  test('leaves a dynamic import() of a variable alone', async () => {
    expect(await sourceMessages(file, `export const load = (path: string) => import(path)\n`)).toEqual([])
  })
  test('leaves a bare package specifier alone', () => expectAllowed(file, 'cli/index'))
})

describe('a non-canonical spelling', () => {
  const file = 'src/engine/db/sample.ts'
  for (const specifier of ['./../../cli/index', '../../engine/../cli/index', '../../../src/cli/index', '../../cli/index.ts', '../../cli']) {
    test(`refuses ${specifier}`, () => expectRefused(file, specifier))
  }
  test('refuses from a file nested ten folders deep', () =>
    expectRefused('src/engine/a/b/c/d/e/f/g/h/i/j/sample.ts', `${'../'.repeat(11)}cli/index`))
  test('allows a detour that lands back in engine/', () => expectAllowed(file, '../../cli/../engine/common/paths'))
})

describe('adapters/', () => {
  test('adapters/common/ refuses cli/', () => expectRefused('src/adapters/common/sample.ts', '../../cli/index'))
  test('the registry refuses mcp/', () => expectRefused('src/adapters/registry.ts', '../mcp/server'))
  test('a vendor folder refuses dashboard/', () => expectRefused(`src/adapters/${firstVendor}/index.ts`, '../../dashboard/server'))
  test('a vendor folder refuses web/', () => expectRefused(`src/adapters/${firstVendor}/index.ts`, '../../../web/src/lib/api'))
  test('adapters/ allows engine/', () => expectAllowed('src/adapters/registry.ts', '../engine/db/client'))
  test('a vendor folder allows adapters/common/', () => expectAllowed(`src/adapters/${firstVendor}/index.ts`, '../common/diff'))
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
  test('names exactly the six engine schema files it may import', () => {
    expect([...WEB_SCHEMA_IMPORTS].sort()).toEqual(['src/engine/applications/pending-reasons', 'src/engine/cv/resume', 'src/engine/permissions/modes', 'src/engine/posting/fields', 'src/engine/profile/profile-fields', 'src/engine/profile/profile-skill-schema'])
  })
  for (const schema of WEB_SCHEMA_IMPORTS) {
    test(`allows ${schema}`, () => expectAllowed('web/src/lib/sample.ts', `../../../${schema}`))
  }
  for (const specifier of ['../../../src/engine/db/client', '../../../src/engine/posting/fields-extra', '../../../src/engine/permissions/permissions', '../../../src/dashboard/server', '../../../src']) {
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

test('the lint rule keeps the other rules on for every part', async () => {
  for (const { folder } of IMPORT_BOUNDARIES) {
    const config = await eslint.calculateConfigForFile(join(ROOT, folder, 'sample.ts'))
    expect(config.rules['no-magic-numbers'][0]).toBe(2)
    expect(config.rules['sonarjs/no-duplicate-string'][0]).toBe(2)
  }
})
