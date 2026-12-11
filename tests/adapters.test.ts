import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parse } from 'smol-toml'
import { type Json, type Sandbox, sandbox, snapshot } from './helpers'
import { SKILLS, TEMPLATES } from '../src/engine/common/assets'
import {
  BROWSER_SITE_PERMISSION_STEP, CLAUDE_BINARY, CLAUDE_CHROME, CLAUDE_COST_CAP_SUBTYPE, CLAUDE_FILE_TOOLS, CLAUDE_FLAGS,
  CLAUDE_ISOLATED_SETTING_SOURCES, CLAUDE_MODELS, CLAUDE_TURN_LIMIT_SUBTYPE, claudeCode,
} from '../src/adapters/claude-code'
import { TOOL_SERVER_NAME, toolServerCommand, toolServerName } from '../src/adapters/common/tool-server'
import { BINARY_NAME_ENV, binaryIdentity } from '../src/engine/common/binary'
import { CODEX_TRUST_NOTE, codex, mergeCodexConfig, removeCodexServer } from '../src/adapters/codex'
import { mergeAgentsMd } from '../src/adapters/common/agents-file'
import { unifiedDiff } from '../src/adapters/common/diff'
import { skillFrontMatter } from '../src/adapters/common/skills'
import { gemini } from '../src/adapters/gemini'
import { browserOption, headlessCommand, streamedCommand, unsupportedFields } from '../src/adapters/headless'
import type { Capability, HeadlessField, HeadlessRequest, HostContext, SessionEvent, StreamedRequest } from '../src/adapters/host-adapter'
import type { SessionEvent as ChatSessionEvent } from '../src/dashboard/agent'
import {
  FALLBACK_HOST_ID, HOST_IDS, adapterById, allAdapters, defaultHostId, detectedAdapters,
} from '../src/adapters/registry'
import { installableSkillFiles, skillNames } from '../src/engine/common/paths'

const LABEL = '~/search/.jobduck'

let box: Sandbox
let ctx: HostContext
let entry: { command: string; args: string[]; env: { JOBDUCK_HOME: string } }
let tomlEntry: string
beforeEach(() => {
  box = sandbox()
  ctx = { workspace: box.workspace, home: join(box.userHome, 'search', '.jobduck'), userHome: box.userHome, pathEnv: '', dryRun: true,
    binary: binaryIdentity(join(box.root, 'bin', 'jobduck'), {}),
  }
  entry = { command: 'jobduck', args: ['mcp'], env: { JOBDUCK_HOME: ctx.home } }
  tomlEntry = `[mcp_servers.jobduck]\ncommand = "jobduck"\nargs = ["mcp"]\nenv = { JOBDUCK_HOME = ${JSON.stringify(ctx.home)} }\n`
})
afterEach(() => box.cleanup())

const block = () => mergeAgentsMd(null, LABEL)

const skillPaths = (dir: string) => skillNames().flatMap((name) => installableSkillFiles(name).map(([file]) => join(dir, name, file)))
const shipped = (name: string) => SKILLS[name]!['SKILL.md']!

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

test('Claude Code dry run merges .mcp.json, adds the skill folders, and writes nothing', () => {
  write(join(box.workspace, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } }, extra: 1 }, null, 2))
  write(join(box.workspace, 'CLAUDE.md'), '# Project\n')
  const before = snapshot(box.root)

  const changes = claudeCode.install.register(ctx)
  expect(snapshot(box.root)).toEqual(before)
  expect(changes.map((c) => c.path)).toEqual([
    ...['.mcp.json', 'AGENTS.md', 'CLAUDE.md'].map((f) => join(box.workspace, f)),
    ...skillPaths(join(box.workspace, '.claude', 'skills')),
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
    .toContain(shipped('jobduck-apply').slice(shipped('jobduck-apply').indexOf('\n---\n') + 5))
})

test('host skill folders carry the whole shipped skill under its jobduck- name', () => {
  const changes = claudeCode.install.register(ctx).filter((change) => change.path.endsWith('SKILL.md'))
  expect(changes).toHaveLength(skillNames().length)
  for (const [index, name] of skillNames().entries()) {
    const meta = skillFrontMatter(changes[index]!.after, ['model', 'effort'])
    expect(meta.fields.name).toBe(name)
    expect(meta.fields.description).toBe(skillFrontMatter(shipped(name)).fields.description!)
    expect(changes[index]!.after).not.toContain('Read and follow')
    expect(changes[index]!.after).toEndWith(shipped(name).slice(shipped(name).indexOf('\n---\n')))
    expect(changes[index]!.diff).toContain('--- /dev/null')
  }
})

test('Claude Code skills map the model tier and keep the effort at the top level; Codex gets SKILL.md as shipped', () => {
  const skill = (changes: ReturnType<typeof claudeCode.install.register>, name: string) =>
    changes.find((change) => change.path.endsWith(join(`jobduck-${name}`, 'SKILL.md')))!.after
  const claude = claudeCode.install.register(ctx)
  expect(skill(claude, 'cv')).toContain('  effort: high\nmodel: opus\neffort: high\n---\n')
  expect(skill(claude, 'sort-mail')).toContain('  model: small\nmodel: haiku\n---\n')
  expect(skill(claude, 'sort-mail')).not.toContain('effort:')
  expect(skillFrontMatter(skill(claude, 'apply'), ['model', 'effort']).fields.model).toBe('sonnet')
  expect(() => skillFrontMatter(skill(claude, 'apply'))).toThrow('unknown key model')
  const codexSkills = codex.install.register(ctx).filter((change) => change.path.endsWith('SKILL.md'))
  expect(codexSkills).toHaveLength(skillNames().length)
  for (const [index, name] of skillNames().entries()) expect(codexSkills[index]!.after).toBe(shipped(name))
})

test('Codex dry run appends the server table and preserves other sections byte for byte', () => {
  const fixture = '# my codex config\nmodel = "o3"   # keep this comment\n\n[mcp_servers.other]\ncommand = "other"\nargs = []\n\n[profiles.fast]\nmodel = "o4-mini"\n'
  const path = join(box.userHome, '.codex', 'config.toml')
  write(path, fixture)
  const before = snapshot(box.root)

  const changes = codex.install.register(ctx)
  expect(snapshot(box.root)).toEqual(before)
  expect(changes.map((c) => c.path)).toEqual([
    path, join(box.workspace, 'AGENTS.md'), ...skillPaths(join(box.workspace, '.agents', 'skills')),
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

test('jobduck-dev registers its own tool server beside jobduck in every host, and jobduck\'s entry stays as today', () => {
  const dev: HostContext = { ...ctx, binary: binaryIdentity(join(box.root, 'bin', 'jobduck-dev'), {}) }
  const devEntry = { command: 'jobduck-dev', args: ['mcp'], env: { JOBDUCK_HOME: ctx.home } }
  const servers = (host: typeof claudeCode | typeof codex | typeof gemini) => {
    const text = readFileSync(host.install.configPath(ctx), 'utf8')
    return host.id === 'codex' ? (parse(text) as Record<string, Json>).mcp_servers : JSON.parse(text).mcpServers
  }
  for (const host of [claudeCode, codex, gemini]) {
    host.install.register({ ...ctx, dryRun: false })
    expect(host.install.isRegistered(dev)).toBe(false)
    host.install.register({ ...dev, dryRun: false })
    expect(host.install.isRegistered(dev)).toBe(true)
    expect(host.install.isRegistered(ctx)).toBe(true)
    expect(servers(host)).toEqual({ jobduck: entry, 'jobduck-dev': devEntry })
    expect(host.install.register(dev)).toEqual([])
    expect(host.install.register(ctx)).toEqual([])
  }
  expect(readFileSync(codex.install.configPath(ctx), 'utf8')).toBe(
    `${tomlEntry}\n[mcp_servers.jobduck-dev]\ncommand = "jobduck-dev"\nargs = ["mcp"]\nenv = { JOBDUCK_HOME = ${JSON.stringify(ctx.home)} }\n`,
  )
})

test('unregister removes only the entry named for its binary in every host, and is a no-op when it is absent', () => {
  const branch: HostContext = { ...ctx, binary: binaryIdentity(join(box.root, 'bin', 'jobduck-feat-x'), {}) }
  for (const host of [claudeCode, codex, gemini]) {
    host.install.register({ ...ctx, dryRun: false })
    const stableOnly = readFileSync(host.install.configPath(ctx), 'utf8')
    host.install.register({ ...branch, dryRun: false })
    expect(host.install.unregister(branch)).toHaveLength(1)
    expect(host.install.isRegistered(branch)).toBe(true)
    expect(host.install.unregister({ ...branch, dryRun: false })).toHaveLength(1)
    expect(host.install.isRegistered(branch)).toBe(false)
    expect(host.install.isRegistered(ctx)).toBe(true)
    expect(readFileSync(host.install.configPath(ctx), 'utf8')).toBe(stableOnly)
    expect(host.install.unregister({ ...branch, dryRun: false })).toEqual([])
  }
})

test('removing a Codex server keeps the rest of the file as written, comments included', () => {
  const other = '# my settings\nmodel = "o3"\n\n[mcp_servers.other]\ncommand = "other"\n'
  const branchBlock = '[mcp_servers.jobduck-feat-x]\ncommand = "jobduck-feat-x"\nargs = ["mcp"]\n'
  expect(removeCodexServer(`${other}\n${branchBlock}`, 'jobduck-feat-x')).toBe(other)
  const otherTable = '[mcp_servers.other]\ncommand = "other"\n'
  expect(removeCodexServer(`${branchBlock}\n${otherTable}`, 'jobduck-feat-x')).toBe(otherTable)
  expect(removeCodexServer(branchBlock, 'jobduck-feat-x')).toBe('')
  expect(removeCodexServer(other, 'jobduck-feat-x')).toBeNull()
  expect(removeCodexServer(null, 'jobduck-feat-x')).toBeNull()
})

test('a binary name with a dot is quoted as a Codex table key and found again', () => {
  const entry = toolServerCommand(binaryIdentity('/opt/jobduck-v1.2', {}))
  const after = mergeCodexConfig(null, entry, 'jobduck-v1.2')
  expect(after).toBe('[mcp_servers."jobduck-v1.2"]\ncommand = "jobduck-v1.2"\nargs = ["mcp"]\n')
  expect(mergeCodexConfig(after, entry, 'jobduck-v1.2')).toBe(after)
})

test('the binary identity comes from the executable name, an override, or jobduck when run from source', () => {
  const at = (name: string) => binaryIdentity(join(box.root, 'bin', name), {})
  expect(at('jobduck')).toEqual({ name: 'jobduck', kind: 'stable', suffix: null })
  expect(at('jobduck.exe')).toEqual({ name: 'jobduck', kind: 'stable', suffix: null })
  expect(at('jobduck-rc')).toEqual({ name: 'jobduck-rc', kind: 'rc', suffix: 'rc' })
  expect(at('jobduck-dev.EXE')).toEqual({ name: 'jobduck-dev', kind: 'dev', suffix: 'dev' })
  expect(at('jobduck-local')).toEqual({ name: 'jobduck-local', kind: 'local', suffix: 'local' })
  expect(at('jobduck-feat-dark-mode')).toEqual({ name: 'jobduck-feat-dark-mode', kind: 'branch', suffix: 'feat-dark-mode' })
  for (const raw of ['jobduck-darwin-arm64', 'jobduck-darwin-x64', 'jobduck-linux-x64', 'jobduck-linux-arm64', 'jobduck-windows-x64.exe']) {
    expect(at(raw)).toEqual({ name: 'jobduck', kind: 'stable', suffix: null })
  }
  expect(at('jobduck-linux-x64-fix').kind).toBe('branch')
  expect(at('jobduck-Dev')).toEqual({ name: 'jobduck-dev', kind: 'dev', suffix: 'dev' })
  expect(at('jobduck-LOCAL')).toEqual({ name: 'jobduck-local', kind: 'local', suffix: 'local' })
  expect(at('jobduck-DARWIN-ARM64')).toEqual({ name: 'jobduck', kind: 'stable', suffix: null })
  expect(at('jobduck-Feat-X')).toEqual({ name: 'jobduck-feat-x', kind: 'branch', suffix: 'feat-x' })
  expect(at('bun')).toEqual({ name: 'jobduck', kind: 'stable', suffix: null })
  expect(at('jobduck-')).toEqual({ name: 'jobduck', kind: 'stable', suffix: null })
  expect(binaryIdentity(join(box.root, 'bin', 'bun'), { [BINARY_NAME_ENV]: 'jobduck-dev' }).kind).toBe('dev')
  expect(binaryIdentity(join(box.root, 'bin', 'jobduck-dev'), { [BINARY_NAME_ENV]: '' }).kind).toBe('dev')
  expect(() => binaryIdentity(join(box.root, 'bin', 'bun'), { [BINARY_NAME_ENV]: 'jobduck-../x' })).toThrow(BINARY_NAME_ENV)
  expect(toolServerCommand(at('jobduck'))).toEqual({ command: 'jobduck', args: ['mcp'] })
  expect(toolServerName(at('jobduck-rc'))).toBe('jobduck-rc')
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

test('AGENTS.md written by jobduck 0.1.x is replaced by the block when the home is labelled ~/.jobduck, the label it hardcoded', () => {
  const legacy = readFileSync(join(import.meta.dir, 'fixtures', 'agents-0.1.md'), 'utf8')
  const label = '~/.jobduck'
  expect(mergeAgentsMd(legacy, label)).toBe(mergeAgentsMd(null, label))
  expect(mergeAgentsMd(`${legacy}edited\n`, label)).toBe(`${legacy}edited\n\n${mergeAgentsMd(null, label)}`)
})

test('Codex gets the AGENTS.md block, since Codex reads AGENTS.md itself', () => {
  codex.install.register({ ...ctx, dryRun: false })
  expect(readFileSync(join(box.workspace, 'AGENTS.md'), 'utf8')).toBe(block())
})

const ALL_CAPABILITIES: Capability[] = ['browse', 'mail', 'headless', 'ask']
const INSTALL_PARTS = ['configPath', 'isRegistered', 'managedFiles', 'register', 'unregister']

test('every adapter provides the six parts of the contract', () => {
  for (const adapter of allAdapters()) {
    expect(typeof adapter.detect).toBe('function')
    expect(Object.keys(adapter.install).sort()).toEqual(INSTALL_PARTS)
    expect(adapter.models === null || typeof adapter.models === 'object').toBe(true)
    expect(adapter.capabilities.every((capability) => ALL_CAPABILITIES.includes(capability))).toBe(true)
    expect(adapter.headless.command({ prompt: 'x' }).argv.at(-1)).toBe('x')
    expect(adapter.headless.supports).toContain('prompt')
    expect(adapter.headless.supports.includes('structuredResult')).toBe(adapter.headless.readResult !== null)
    expect(adapter.headless.supports.includes('allowedTools')).toBe(adapter.headless.toolNames !== null)
    expect(adapter.headless.supports.includes('browser')).toBe(adapter.browse !== null)
    expect(adapter.capabilities.includes('browse')).toBe(adapter.browse !== null)
    if (adapter.browse) expect(adapter.browse.options.map((option) => option.id)).toContain(adapter.browse.defaultOption)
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

const FULL_REQUEST: Required<HeadlessRequest> = {
  prompt: 'Apply', allowedTools: ['a', 'b'], maxTurns: 7, timeoutMs: 60_000, maxCostUsd: 1.5,
  toolServerConfigPath: '/sandbox/mcp.json', isolateSettings: true, systemNote: 'Be brief.', resumeSessionId: 'session-a',
  browser: CLAUDE_CHROME.id, structuredResult: true,
}
const REQUEST_FIELDS = Object.keys(FULL_REQUEST) as HeadlessField[]

test('a prompt-only request gives each host its plain headless command', () => {
  expect(claudeCode.headless.command({ prompt: 'x' })).toEqual({ argv: ['claude', '-p', 'x'] })
  expect(codex.headless.command({ prompt: 'x' })).toEqual({ argv: ['codex', 'exec', 'x'] })
  expect(gemini.headless.command({ prompt: 'x' })).toEqual({ argv: ['gemini', '-p', 'x'] })
})

test('Claude Code supports every request field and builds the full command from it', () => {
  expect([...claudeCode.headless.supports].sort()).toEqual([...REQUEST_FIELDS].sort())
  const built = headlessCommand(claudeCode, FULL_REQUEST)
  if (!built.ok) throw new Error(`unsupported: ${built.unsupported.join(', ')}`)
  expect(built.command).toEqual({
    argv: [
      'claude', '-p', '--output-format', 'json', '--verbose', '--strict-mcp-config', '--mcp-config', '/sandbox/mcp.json',
      '--setting-sources', 'project', '--allowedTools', 'a,b', '--max-turns', '7', '--max-budget-usd', '1.5',
      '--append-system-prompt', `Be brief. ${CLAUDE_CHROME.systemNote}`, '--chrome', '--resume', 'session-a', '--', 'Apply',
    ],
    timeoutMs: 60_000,
  })
})

test('Claude Code names its file tools, tool-server tools and browser tools', () => {
  expect(claudeCode.headless.toolNames!.files).toEqual(['Read', 'Write', 'Edit', 'Glob'])
  expect(claudeCode.headless.toolNames!.toolServer('jobduck', 'record_application')).toBe('mcp__jobduck__record_application')
  expect(browserOption(claudeCode).id).toBe('chrome')
  expect(browserOption(claudeCode).tools).toContain('mcp__claude-in-chrome__tabs_create_mcp')
})

const claudeResult = (overrides: Record<string, unknown> = {}) => JSON.stringify({
  type: 'result', subtype: 'success', session_id: 's-1', result: 'done', total_cost_usd: 0.25, num_turns: 3, is_error: false,
  ...overrides,
})

test('Claude Code reads the result text, cost, session, turns and the reported skills and tool servers', () => {
  const read = claudeCode.headless.readResult!
  expect(read(claudeResult())).toEqual({
    sessionId: 's-1', resultText: 'done', costUsd: 0.25, numTurns: 3, isError: false, stopReason: 'completed',
  })
  const init = { type: 'system', subtype: 'init', skills: ['jobduck-apply'], mcp_servers: [{ name: 'jobduck', status: 'connected' }] }
  expect(read(`[${JSON.stringify(init)},${claudeResult()}]`).init).toEqual({
    skills: ['jobduck-apply'], mcpServers: [{ name: 'jobduck', status: 'connected' }],
  })
  expect(() => read('not json')).toThrow('did not print JSON')
  expect(() => read(JSON.stringify({ type: 'system' }))).toThrow('no result message')
})

test('Claude Code maps why the session stopped to a vendor-neutral reason', () => {
  const read = claudeCode.headless.readResult!
  expect(read(claudeResult({ subtype: CLAUDE_COST_CAP_SUBTYPE, is_error: true })).stopReason).toBe('cost_cap')
  expect(read(claudeResult({ subtype: CLAUDE_TURN_LIMIT_SUBTYPE, is_error: true })).stopReason).toBe('turn_limit')
  expect(read(claudeResult({ subtype: 'error_during_execution', is_error: true })).stopReason).toBe('error')
})

test('Codex and Gemini declare every field but the prompt unsupported, and a request using them builds no command', () => {
  for (const adapter of [codex, gemini]) {
    expect(adapter.headless.supports).toEqual(['prompt'])
    expect(adapter.headless.readResult).toBeNull()
    expect(adapter.headless.toolNames).toBeNull()
    expect(adapter.browse).toBeNull()
    expect(unsupportedFields(adapter, FULL_REQUEST).sort()).toEqual(REQUEST_FIELDS.filter((field) => field !== 'prompt').sort())
    expect(headlessCommand(adapter, { prompt: 'x', maxTurns: 3 })).toEqual({ ok: false, unsupported: ['maxTurns'] })
    expect(headlessCommand(adapter, { prompt: 'x' })).toEqual({ ok: true, command: adapter.headless.command({ prompt: 'x' }) })
    expect(() => browserOption(adapter)).toThrow('unknown browser')
  }
})

test('a browser option the adapter does not list is reported unsupported', () => {
  expect(headlessCommand(claudeCode, { prompt: 'x', browser: 'playwright' })).toEqual({ ok: false, unsupported: ['browser'] })
  expect(() => browserOption(claudeCode, 'playwright')).toThrow('unknown browser "playwright"')
})

type Assert<T extends true> = T
export type SessionEventsFitTheChat = Assert<SessionEvent extends ChatSessionEvent ? true : false>

const STREAMED_REQUEST: StreamedRequest = {
  prompt: 'Augment my Acme role.', promptOnStdin: true, modelTier: 'large', neverAsk: true, isolateSettings: true,
  toolServers: { [TOOL_SERVER_NAME]: { command: 'jobduck', args: ['mcp'] } }, builtInTools: [], allowedTools: ['a', 'b'],
  systemNote: 'Be brief.', resumeSessionId: 'session-a',
}

test('the streamed run is an optional part: Claude Code provides it, Codex and Gemini declare it missing', () => {
  expect(claudeCode.headless.streamed).not.toBeNull()
  expect(claudeCode.headless.streamed!.binary).toBe(CLAUDE_BINARY)
  for (const adapter of [codex, gemini]) {
    expect(adapter.headless.streamed).toBeNull()
    expect(() => streamedCommand(adapter, { prompt: 'x' })).toThrow(`${adapter.label} has no streamed headless run`)
  }
})

test('Claude Code builds the streamed command with the prompt on stdin and the large-tier model', () => {
  const built = streamedCommand(claudeCode, STREAMED_REQUEST)
  if (!built.ok) throw new Error(`unsupported: ${built.unsupported.join(', ')}`)
  expect(built.command).toEqual({
    argv: [
      'claude', '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', CLAUDE_MODELS.large,
      '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--strict-mcp-config',
      '--mcp-config', JSON.stringify({ mcpServers: STREAMED_REQUEST.toolServers }), '--tools', '', '--allowedTools', 'a,b',
      '--append-system-prompt', 'Be brief.', '--resume', 'session-a',
    ],
    stdin: 'Augment my Acme role.',
  })
})

test('Claude Code puts the streamed prompt after the options when it is not on stdin', () => {
  expect(claudeCode.headless.streamed!.command({ prompt: 'x' })).toEqual({
    argv: ['claude', '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--', 'x'],
  })
})

test('a streamed request with a field the streamed run does not support builds no command', () => {
  expect(streamedCommand(claudeCode, { prompt: 'x', maxTurns: 3, browser: CLAUDE_CHROME.id })).toEqual({
    ok: false, unsupported: ['maxTurns', 'browser'],
  })
})

test('Claude Code reads stream lines into vendor-neutral session events with the tool server prefix removed', () => {
  const read = (value: unknown) => claudeCode.headless.streamed!.readLine(JSON.stringify(value), TOOL_SERVER_NAME)
  const tool = (name: string) => claudeCode.headless.toolNames!.toolServer(TOOL_SERVER_NAME, name)
  expect(read({ type: 'system', subtype: 'init', session_id: 's-1' })).toEqual([{ type: 'session', sessionId: 's-1' }])
  expect(read({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } } }))
    .toEqual([{ type: 'text', text: 'Hi' }])
  expect(read({ type: 'assistant', message: { content: [{ type: 'tool_use', name: tool('get_profile') }] } }))
    .toEqual([{ type: 'tool', name: 'get_profile' }])
  expect(read({ type: 'result', is_error: true, session_id: 's-1', permission_denials: [{ tool_name: tool('get_profile') }, { tool_name: 'Bash' }] }))
    .toEqual([{ type: 'done', sessionId: 's-1', denials: ['get_profile', 'Bash'], isError: true }])
  expect(read({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu_1', name: tool('get_profile') }] } }))
    .toEqual([{ type: 'tool', name: 'get_profile', id: 'tu_1' }])
  expect(read({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'ok' }] } }))
    .toEqual([{ type: 'tool_output', id: 'tu_1', isError: false, text: 'ok' }])
  expect(claudeCode.headless.streamed!.readLine('not json', TOOL_SERVER_NAME)).toBeNull()
  expect(read({ type: 'user' })).toBeNull()
})

const SRC = resolve(import.meta.dir, '..', 'src')
const SCRIPTS = resolve(import.meta.dir, '..', 'scripts')
const EVALS = resolve(import.meta.dir, '..', 'test-sites', 'evals')
const ROOT = resolve(SRC, '..')
const ADAPTERS_DIR = join(SRC, 'adapters')
const ESLINT_CONFIG = '../eslint.config.js'
const { IMPORT_BOUNDARIES, VENDOR_FOLDERS }: {
  IMPORT_BOUNDARIES: { folder: string, forbidden: string[] }[]
  VENDOR_FOLDERS: string[]
} = await import(ESLINT_CONFIG)
const VENDOR_DIRS = VENDOR_FOLDERS.map((folder) => resolve(ROOT, folder))
const REGISTRY = join(ADAPTERS_DIR, 'registry')
const ADAPTER_FREE_DIRS = IMPORT_BOUNDARIES
  .filter((boundary) => boundary.folder.startsWith('src/') && boundary.forbidden.some((target) => resolve(ROOT, target) === ADAPTERS_DIR))
  .map((boundary) => resolve(ROOT, boundary.folder))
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
  const files = [...sourceFiles(SRC), ...sourceFiles(SCRIPTS), ...sourceFiles(EVALS)]
    .filter((file) => !isInside(file, ADAPTERS_DIR) && !isInside(file, BUILT_DASHBOARD))
  const idLiteral = new RegExp(`(['"\`])(?:${HOST_IDS.join('|')})\\1`)
  const offenders: string[] = []
  for (const file of files) {
    for (const target of relativeImports(file)) if (vendorOf(target)) offenders.push(imports(file, target))
    if (idLiteral.test(readFileSync(file, 'utf8'))) offenders.push(`${relative(SRC, file)} names a vendor id`)
  }
  expect(files.length).toBeGreaterThan(0)
  expect(files.some((file) => isInside(file, EVALS))).toBe(true)
  expect(offenders).toEqual([])
})

test('no file under src/engine/, src/dashboard/ or src/mcp/ imports from src/adapters/', () => {
  expect(ADAPTER_FREE_DIRS.map((dir) => relative(SRC, dir)).sort()).toEqual(['dashboard', 'engine', 'mcp'])
  const files = ADAPTER_FREE_DIRS.flatMap(sourceFiles)
  const offenders = files.flatMap((file) =>
    relativeImports(file).filter((target) => isInside(target, ADAPTERS_DIR)).map((target) => imports(file, target)))
  expect(files.length).toBeGreaterThan(0)
  expect(offenders).toEqual([])
})

const CLAUDE_HEADLESS_LITERALS = [
  CLAUDE_BINARY, ...Object.values(CLAUDE_FLAGS), CLAUDE_ISOLATED_SETTING_SOURCES, ...CLAUDE_FILE_TOOLS, CLAUDE_COST_CAP_SUBTYPE,
  CLAUDE_TURN_LIMIT_SUBTYPE, CLAUDE_CHROME.id, ...CLAUDE_CHROME.argv, ...CLAUDE_CHROME.tools,
]
const SAMPLE_SERVER = 'server'
const sampleToolName = claudeCode.headless.toolNames!.toolServer(SAMPLE_SERVER, 'tool')
const TOOL_SERVER_TOOL_PREFIX = sampleToolName.slice(0, sampleToolName.indexOf(SAMPLE_SERVER))
const quoted = (value: string) => new RegExp(`(['"\`])${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`)

test('test-sites/evals names no Claude Code binary, flag, setting, subtype, browser option or tool name', () => {
  const offenders: string[] = []
  for (const file of sourceFiles(EVALS)) {
    const text = readFileSync(file, 'utf8')
    for (const literal of CLAUDE_HEADLESS_LITERALS) {
      if (quoted(literal).test(text)) offenders.push(`${relative(EVALS, file)} names ${literal}`)
    }
    if (text.includes(TOOL_SERVER_TOOL_PREFIX)) offenders.push(`${relative(EVALS, file)} builds tool names with ${TOOL_SERVER_TOOL_PREFIX}`)
    for (const target of relativeImports(file)) if (vendorOf(target)) offenders.push(imports(file, target))
  }
  expect(offenders).toEqual([])
})
