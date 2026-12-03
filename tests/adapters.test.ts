import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parse } from 'smol-toml'
import { type Json, type Sandbox, sandbox, snapshot } from './helpers'
import { TEMPLATES } from '../src/assets'
import { BROWSER_SITE_PERMISSION_STEP, CLAUDE_MODELS, claudeCode } from '../src/adapters/claude-code'
import { CODEX_TRUST_NOTE, codex, mergeCodexConfig } from '../src/adapters/codex'
import { mergeAgentsMd } from '../src/adapters/common/agents-file'
import { unifiedDiff } from '../src/adapters/common/diff'
import { skillFrontMatter } from '../src/adapters/common/skills'
import { gemini } from '../src/adapters/gemini'
import type { Capability, HostContext } from '../src/adapters/host-adapter'
import {
  FALLBACK_HOST_ID, HOST_IDS, adapterById, allAdapters, defaultHostId, detectedAdapters,
} from '../src/adapters/registry'
import { skillNames } from '../src/paths'

const LABEL = '~/search/.jobduck'

let box: Sandbox
let ctx: HostContext
let entry: { command: string; args: string[]; env: { JOBDUCK_HOME: string } }
let tomlEntry: string
beforeEach(() => {
  box = sandbox()
  ctx = { workspace: box.workspace, home: join(box.userHome, 'search', '.jobduck'), userHome: box.userHome, pathEnv: '', dryRun: true }
  entry = { command: 'jobduck', args: ['mcp'], env: { JOBDUCK_HOME: ctx.home } }
  tomlEntry = `[mcp_servers.jobduck]\ncommand = "jobduck"\nargs = ["mcp"]\nenv = { JOBDUCK_HOME = ${JSON.stringify(ctx.home)} }\n`
})
afterEach(() => box.cleanup())

const block = () => mergeAgentsMd(null, LABEL)

const pointerPaths = (dir: string) => skillNames().map((name) => join(dir, `jobduck-${name}`, 'SKILL.md'))

const write = (path: string, text: string) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

test('unifiedDiff renders creations and edits', () => {
  expect(unifiedDiff('f', null, 'a\nb\n')).toBe('--- /dev/null\n+++ f\n@@ -0,0 +1,2 @@\n+a\n+b\n')
  expect(unifiedDiff('f', 'a\nb\nc\n', 'a\nB\nc\n')).toBe('--- f\n+++ f\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n')
  expect(unifiedDiff('f', 'same\n', 'same\n')).toBe('')
})

test('detection uses config files or binaries on PATH', () => {
  expect([claudeCode, codex, gemini].map((host) => host.detect(ctx))).toEqual([false, false, false])
  write(join(box.userHome, '.codex', 'config.toml'), 'model = "o3"\n')
  const bin = join(box.root, 'bin')
  write(join(bin, 'gemini'), '')
  const withPath = { ...ctx, pathEnv: bin }
  expect([claudeCode, codex, gemini].map((host) => host.detect(withPath))).toEqual([false, true, true])
})

test('Claude Code dry run merges .mcp.json, adds pointers, and writes nothing', () => {
  write(join(box.workspace, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } }, extra: 1 }, null, 2))
  write(join(box.workspace, 'CLAUDE.md'), '# Project\n')
  const before = snapshot(box.root)

  const changes = claudeCode.install.register(ctx)
  expect(snapshot(box.root)).toEqual(before)
  expect(changes.map((c) => c.path)).toEqual([
    ...['.mcp.json', 'AGENTS.md', 'CLAUDE.md'].map((f) => join(box.workspace, f)),
    ...pointerPaths(join(box.workspace, '.claude', 'skills')),
  ])

  const merged = JSON.parse(changes[0]!.after)
  expect(merged).toEqual({
    mcpServers: { other: { command: 'x' }, jobduck: entry },
    extra: 1,
  })
  expect(changes[0]!.diff).toContain('+    "jobduck": {')
  expect(changes[1]!.diff).toContain('--- /dev/null')
  expect(changes[2]!.after).toBe('# Project\n\n@AGENTS.md\n')
  expect(changes[2]!.diff).toContain('+@AGENTS.md')
})

test('Claude Code registration is idempotent once applied', () => {
  write(join(box.workspace, 'AGENTS.md'), 'mine\n')
  expect(claudeCode.install.isRegistered(ctx)).toBe(false)
  claudeCode.install.register({ ...ctx, dryRun: false })
  expect(claudeCode.install.isRegistered(ctx)).toBe(true)
  expect(readFileSync(join(box.workspace, 'AGENTS.md'), 'utf8')).toBe(`mine\n\n${block()}`)
  expect(readFileSync(join(box.workspace, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n')
  expect(claudeCode.install.register(ctx)).toEqual([])
  expect(readFileSync(join(box.workspace, '.claude', 'skills', 'jobduck-apply', 'SKILL.md'), 'utf8'))
    .toContain(`Read and follow \`${LABEL}/skills/apply.md\`.`)
})

test('skill pointers carry the jobduck- name and the skill description', () => {
  const changes = claudeCode.install.register(ctx).filter((change) => change.path.endsWith('SKILL.md'))
  expect(changes).toHaveLength(skillNames().length)
  for (const [index, name] of skillNames().entries()) {
    const meta = skillFrontMatter(changes[index]!.after)
    expect(meta.name).toBe(`jobduck-${name}`)
    expect(meta.description!.length).toBeGreaterThan(20)
    expect(changes[index]!.after).toEndWith(`Read and follow \`${LABEL}/skills/${name}.md\`.\n`)
    expect(changes[index]!.diff).toContain('--- /dev/null')
  }
})

test('Claude Code skill pointers map the model tier and keep the effort; Codex pointers carry neither', () => {
  const pointer = (changes: ReturnType<typeof claudeCode.install.register>, name: string) =>
    changes.find((change) => change.path.endsWith(join(`jobduck-${name}`, 'SKILL.md')))!.after
  const claude = claudeCode.install.register(ctx)
  expect(pointer(claude, 'cv')).toContain('model: opus\neffort: high\n')
  expect(pointer(claude, 'sort-mail')).toContain('model: haiku\n')
  expect(pointer(claude, 'sort-mail')).not.toContain('effort:')
  expect(skillFrontMatter(pointer(claude, 'apply')).model).toBe('sonnet')
  const codexPointers = codex.install.register(ctx).filter((change) => change.path.endsWith('SKILL.md'))
  expect(codexPointers).toHaveLength(skillNames().length)
  for (const change of codexPointers) {
    expect(change.after).not.toContain('model:')
    expect(change.after).not.toContain('effort:')
  }
})

test('Codex dry run appends the server table and preserves other sections byte for byte', () => {
  const fixture = '# my codex config\nmodel = "o3"   # keep this comment\n\n[mcp_servers.other]\ncommand = "other"\nargs = []\n\n[profiles.fast]\nmodel = "o4-mini"\n'
  const path = join(box.userHome, '.codex', 'config.toml')
  write(path, fixture)
  const before = snapshot(box.root)

  const changes = codex.install.register(ctx)
  expect(snapshot(box.root)).toEqual(before)
  expect(changes.map((c) => c.path)).toEqual([
    path, join(box.workspace, 'AGENTS.md'), ...pointerPaths(join(box.workspace, '.agents', 'skills')),
  ])
  expect(changes[0]!.after.startsWith(fixture)).toBe(true)
  expect(changes[0]!.after.slice(fixture.length)).toBe(`\n${tomlEntry}`)
  expect(changes[0]!.diff).toContain('+[mcp_servers.jobduck]')
  const parsed = parse(changes[0]!.after) as Record<string, Json>
  expect(parsed.mcp_servers.other).toEqual({ command: 'other', args: [] })
  expect(parsed.profiles.fast.model).toBe('o4-mini')
})

test('Codex replaces an outdated jobduck table in place', () => {
  const fixture = 'model = "o3"\n\n[mcp_servers.jobduck]\ncommand = "node"\nargs = ["old.js"]\nenv = { A = "1" }\n\n[profiles.fast]\nmodel = "o4-mini"\n'
  const after = mergeCodexConfig(fixture)
  expect(after).toBe('model = "o3"\n\n[mcp_servers.jobduck]\ncommand = "jobduck"\nargs = ["mcp"]\n\n[profiles.fast]\nmodel = "o4-mini"\n')
  expect(mergeCodexConfig(after)).toBe(after)
})

test('Codex creates a config when none exists', () => {
  const changes = codex.install.register(ctx)
  expect(changes[0]!.before).toBeNull()
  expect(changes[0]!.after).toBe(tomlEntry)
})

test('Gemini dry run merges settings.json and adds GEMINI.md', () => {
  const path = join(box.userHome, '.gemini', 'settings.json')
  write(path, JSON.stringify({ theme: 'Dracula', mcpServers: { other: { command: 'y' } } }, null, 2))
  const before = snapshot(box.root)

  const changes = gemini.install.register(ctx)
  expect(snapshot(box.root)).toEqual(before)
  expect(changes.map((c) => c.path)).toEqual([path, join(box.workspace, 'AGENTS.md'), join(box.workspace, 'GEMINI.md')])
  expect(JSON.parse(changes[0]!.after)).toEqual({
    theme: 'Dracula',
    mcpServers: { other: { command: 'y' }, jobduck: entry },
  })
  expect(changes[2]!.after).toBe('See AGENTS.md\n')
  expect(changes.some((c) => c.path.endsWith('SKILL.md'))).toBe(false)
  expect(gemini.install.isRegistered(ctx)).toBe(false)
})

test('AGENTS.md keeps the user text and replaces only the Job Duck block', () => {
  const rendered = block()
  expect(rendered.startsWith('<!-- jobduck:start')).toBe(true)
  expect(rendered.trimEnd().endsWith('<!-- jobduck:end -->')).toBe(true)
  expect(rendered).toBe(TEMPLATES['AGENTS.md']!.split('{{home}}').join(LABEL))
  expect(rendered).not.toContain('{{home}}')
  expect(mergeAgentsMd('', LABEL)).toBe(rendered)
  expect(mergeAgentsMd('# Notes\nkeep me', LABEL)).toBe(`# Notes\nkeep me\n\n${rendered}`)
  const stale = '# Notes\n\n<!-- jobduck:start old -->\nold rules\n<!-- jobduck:end -->\n\n## Mine\nafter\n'
  const merged = mergeAgentsMd(stale, LABEL)
  expect(merged).toBe(`# Notes\n\n${rendered.trimEnd()}\n\n## Mine\nafter\n`)
  expect(mergeAgentsMd(merged, LABEL)).toBe(merged)
})

test('AGENTS.md written by jobduck 0.1.x is replaced by the block', () => {
  const legacy = readFileSync(join(import.meta.dir, 'fixtures', 'agents-0.1.md'), 'utf8')
  expect(mergeAgentsMd(legacy, LABEL)).toBe(block())
  expect(mergeAgentsMd(`${legacy}edited\n`, LABEL)).toBe(`${legacy}edited\n\n${block()}`)
})

test('Codex gets the AGENTS.md block, since Codex reads AGENTS.md itself', () => {
  codex.install.register({ ...ctx, dryRun: false })
  expect(readFileSync(join(box.workspace, 'AGENTS.md'), 'utf8')).toBe(block())
})

const ALL_CAPABILITIES: Capability[] = ['browse', 'mail', 'headless', 'ask']
const INSTALL_PARTS = ['configPath', 'isRegistered', 'register']

test('every adapter provides the six parts of the contract', () => {
  for (const adapter of allAdapters()) {
    expect(typeof adapter.detect).toBe('function')
    expect(Object.keys(adapter.install).sort()).toEqual(INSTALL_PARTS)
    expect(adapter.models === null || typeof adapter.models === 'object').toBe(true)
    expect(adapter.capabilities.every((capability) => ALL_CAPABILITIES.includes(capability))).toBe(true)
    expect(adapter.headless.command({ prompt: 'x' }).argv.at(-1)).toBe('x')
    expect(Array.isArray(adapter.whatIsLeft(ctx))).toBe(true)
  }
})

test('Claude Code provides model tiers, all four capabilities, and names the browser site permission', () => {
  expect(claudeCode.models).toEqual({ small: 'haiku', medium: 'sonnet', large: 'opus' })
  expect(claudeCode.models).toBe(CLAUDE_MODELS)
  expect([...claudeCode.capabilities].sort()).toEqual([...ALL_CAPABILITIES].sort())
  expect(claudeCode.whatIsLeft(ctx)).toEqual([{ text: BROWSER_SITE_PERMISSION_STEP, atInstall: false }])
})

test('Codex and Gemini declare model tiers missing and only the headless capability', () => {
  for (const adapter of [codex, gemini]) {
    expect(adapter.models).toBeNull()
    expect(adapter.capabilities).toEqual(['headless'])
  }
  expect(gemini.whatIsLeft(ctx)).toEqual([])
})

test('Codex asks the user to trust the folder only for a workspace-local home', () => {
  expect(codex.whatIsLeft(ctx)).toEqual([])
  expect(codex.whatIsLeft({ ...ctx, home: join(box.workspace, '.jobduck') })).toEqual([{ text: CODEX_TRUST_NOTE, atInstall: true }])
})

test('the registry derives its ids from the adapters and looks them up by id', () => {
  expect([...HOST_IDS]).toEqual(allAdapters().map((adapter) => adapter.id))
  for (const id of HOST_IDS) expect(adapterById(id).id).toBe(id)
  expect(() => adapterById('nope')).toThrow(`unknown host "nope" (expected one of ${HOST_IDS.join(', ')})`)
  expect(HOST_IDS).toContain(FALLBACK_HOST_ID)
})

test('the registry detects adapters and picks the first registered one as the default host', () => {
  expect(detectedAdapters(ctx)).toEqual([])
  expect(defaultHostId(ctx)).toBe(FALLBACK_HOST_ID)
  const bin = join(box.root, 'bin')
  write(join(bin, 'gemini'), '')
  expect(detectedAdapters({ ...ctx, pathEnv: bin }).map((adapter) => adapter.id)).toEqual([gemini.id])
  gemini.install.register({ ...ctx, dryRun: false })
  expect(defaultHostId(ctx)).toBe(gemini.id)
})

const SRC = resolve(import.meta.dir, '..', 'src')
const SCRIPTS = resolve(import.meta.dir, '..', 'scripts')
const ADAPTERS_DIR = join(SRC, 'adapters')
const SHARED_ADAPTER_DIRS = new Set(['common'])
const VENDOR_DIRS = readdirSync(ADAPTERS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !SHARED_ADAPTER_DIRS.has(entry.name))
  .map((entry) => join(ADAPTERS_DIR, entry.name))
const REGISTRY = join(ADAPTERS_DIR, 'registry')
const VENDOR_CHAT_EXCEPTION = join(SRC, 'dashboard', 'agent.ts')
const BUILT_DASHBOARD = join(SRC, 'dashboard', 'public')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => join(entry.parentPath, entry.name))
}

function relativeImports(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(/(?:from|import)\s*\(?\s*'(\.[^']*)'/g)].map((match) => resolve(dirname(file), match[1]!))
}

const isInside = (path: string, dir: string) => path === dir || path.startsWith(`${dir}${sep}`)
const vendorOf = (path: string) => VENDOR_DIRS.find((dir) => isInside(path, dir))
const imports = (file: string, target: string) => `${relative(SRC, file)} imports ${relative(SRC, target)}`

test('there is one vendor folder per registered adapter', () => {
  expect(VENDOR_DIRS.length).toBe(HOST_IDS.length)
})

test('no vendor folder imports another vendor folder or the registry', () => {
  const offenders: string[] = []
  for (const vendor of VENDOR_DIRS) {
    for (const file of sourceFiles(vendor)) {
      for (const target of relativeImports(file)) {
        const other = vendorOf(target)
        if ((other !== undefined && other !== vendor) || target === REGISTRY) offenders.push(imports(file, target))
      }
    }
  }
  expect(offenders).toEqual([])
})

test('outside src/adapters/ no file imports a vendor folder or names a vendor id', () => {
  const files = [...sourceFiles(SRC), ...sourceFiles(SCRIPTS)]
    .filter((file) => !isInside(file, ADAPTERS_DIR) && !isInside(file, BUILT_DASHBOARD) && file !== VENDOR_CHAT_EXCEPTION)
  const idLiteral = new RegExp(`(['"\`])(?:${HOST_IDS.join('|')})\\1`)
  const offenders: string[] = []
  for (const file of files) {
    for (const target of relativeImports(file)) if (vendorOf(target)) offenders.push(imports(file, target))
    if (idLiteral.test(readFileSync(file, 'utf8'))) offenders.push(`${relative(SRC, file)} names a vendor id`)
  }
  expect(files.length).toBeGreaterThan(0)
  expect(offenders).toEqual([])
})
