import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse, stringify } from 'smol-toml'
import { agentsBlockText } from '../common/agents-file'
import { applyChanges, planChange, readText } from '../common/files'
import { promptOnlyMailSort } from '../common/mail-sort'
import { applyInstall } from '../common/managed'
import { onPath } from '../common/path-lookup'
import { skillFolders } from '../common/skills'
import { type McpServerEntry, contextBinary, mcpServer, toolServerCommand, toolServerName } from '../common/tool-server'
import { homeLabel, isWorkspaceLocal, userHomeOf } from '../common/workspace'
import type { HostAdapter, HostContext } from '../host-adapter'

export const CODEX_TRUST_NOTE = 'Codex reads .codex/config.toml only in trusted projects: trust this folder when Codex asks.'

export const CODEX_MAIL_CONNECT_GUIDE = {
  url: 'https://learn.chatgpt.com/docs/extend/mcp?surface=cli',
  steps: 'Add your mail server under [mcp_servers] in ~/.codex/config.toml, then allow its tools for unattended runs with enabled_tools and approval_policy = "never".',
} as const

export const CODEX_SIGN_IN_FIX = 'Run codex login in a terminal, then try again.'

const codexExec = (prompt: string) => ['codex', 'exec', prompt]

const globalConfigToml = (ctx: HostContext) => join(userHomeOf(ctx), '.codex', 'config.toml')
const codexConfigPath = (ctx: HostContext) =>
  isWorkspaceLocal(ctx) ? join(ctx.workspace, '.codex', 'config.toml') : globalConfigToml(ctx)

const codexSkills = (ctx: HostContext) => skillFolders(join(ctx.workspace, '.agents', 'skills'), null, homeLabel(ctx))

const tableKey = (name: string) => (/^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name))
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function block(name: string, entry: McpServerEntry): string {
  const lines = [
    `[mcp_servers.${tableKey(name)}]`,
    `command = ${JSON.stringify(entry.command)}`,
    `args = [${entry.args.map((arg) => JSON.stringify(arg)).join(', ')}]`,
  ]
  if (entry.env) lines.push(`env = { JOBDUCK_HOME = ${JSON.stringify(entry.env.JOBDUCK_HOME)} }`)
  return `${lines.join('\n')}\n`
}

type Table = Record<string, unknown>

const asTable = (value: unknown): Table | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Table) : undefined

function registeredServer(config: Table, name: string): Table | undefined {
  return asTable(asTable(config.mcp_servers)?.[name])
}

function isCurrent(server: Table | undefined, entry: McpServerEntry): boolean {
  return server !== undefined && server.command === entry.command &&
    JSON.stringify(server.args) === JSON.stringify(entry.args) &&
    asTable(server.env)?.JOBDUCK_HOME === entry.env?.JOBDUCK_HOME
}

function serverLines(lines: string[], name: string): { start: number; end: number } | undefined {
  const key = escapeRegExp(name)
  const header = new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*(?:${key}|"${key}")\\s*\\]\\s*(#.*)?$`)
  const start = lines.findIndex((line) => header.test(line))
  if (start === -1) return undefined
  let end = start + 1
  while (end < lines.length && !/^\s*\[/.test(lines[end]!)) end++
  while (end > start + 1 && lines[end - 1]!.trim() === '') end--
  return { start, end }
}

function textualMerge(before: string, name: string, entry: McpServerEntry): string {
  const lines = before.split('\n')
  const range = serverLines(lines, name)
  if (range === undefined) {
    const trimmed = before.replace(/\n*$/, '')
    return trimmed === '' ? block(name, entry) : `${trimmed}\n\n${block(name, entry)}`
  }
  const tail = lines.slice(range.end).join('\n')
  return [...lines.slice(0, range.start), block(name, entry).replace(/\n$/, ''), ...(tail === '' ? [''] : ['', tail.replace(/^\n+/, '')])]
    .join('\n')
}

function textualRemove(before: string, name: string): string | undefined {
  const lines = before.split('\n')
  const range = serverLines(lines, name)
  if (range === undefined) return undefined
  const head = lines.slice(0, range.start).join('\n').replace(/\n*$/, '')
  const tail = lines.slice(range.end).join('\n').replace(/^\n+/, '')
  if (head === '') return tail
  return tail === '' ? `${head}\n` : `${head}\n\n${tail}`
}

function tryParse(text: string): Table | undefined {
  try {
    return parse(text) as Table
  } catch {
    return undefined
  }
}

export function mergeCodexConfig(
  before: string | null, entry: McpServerEntry = toolServerCommand(), name: string = toolServerName(),
): string {
  const text = before ?? ''
  const config = parse(text) as Table
  if (isCurrent(registeredServer(config, name), entry)) return text
  const merged = textualMerge(text, name, entry)
  const reparsed = tryParse(merged)
  if (reparsed && isCurrent(registeredServer(reparsed, name), entry)) return merged
  const servers = asTable(config.mcp_servers) ?? {}
  return `${stringify({ ...config, mcp_servers: { ...servers, [name]: entry } })}\n`
}

const plain = (table: Table): unknown => JSON.parse(JSON.stringify(table))
const sameData = (a: Table, b: Table) => isDeepStrictEqual(plain(a), plain(b))

/** The config text without the named server, or null when it holds no such server. */
export function removeCodexServer(before: string | null, name: string): string | null {
  const config = tryParse(before ?? '')
  if (config === undefined || registeredServer(config, name) === undefined) return null
  const { mcp_servers: registered, ...rest } = config
  const servers = Object.fromEntries(Object.entries(asTable(registered)!).filter(([key]) => key !== name))
  const expected = Object.keys(servers).length === 0 ? rest : { ...rest, mcp_servers: servers }
  const removed = textualRemove(before!, name)
  const reparsed = removed === undefined ? undefined : tryParse(removed)
  if (reparsed !== undefined && sameData(reparsed, expected)) return removed!
  return `${stringify(expected)}\n`
}

export const codex: HostAdapter<'codex'> = {
  id: 'codex',
  label: 'Codex CLI',
  detect: (ctx) => existsSync(globalConfigToml(ctx)) || existsSync(codexConfigPath(ctx)) || onPath('codex', ctx.pathEnv),
  install: {
    configPath: codexConfigPath,
    isRegistered: (ctx) => {
      const config = tryParse(readText(codexConfigPath(ctx)) ?? '')
      return config !== undefined && registeredServer(config, toolServerName(contextBinary(ctx))) !== undefined
    },
    register: (ctx) =>
      applyInstall(ctx, [
        planChange(codexConfigPath(ctx), mergeCodexConfig(readText(codexConfigPath(ctx)), mcpServer(ctx), toolServerName(contextBinary(ctx)))),
        agentsBlockText(ctx),
        ...codexSkills(ctx),
      ]),
    managedFiles: (ctx) => [agentsBlockText(ctx), ...codexSkills(ctx)],
    unregister: (ctx) => {
      const after = removeCodexServer(readText(codexConfigPath(ctx)), toolServerName(contextBinary(ctx)))
      return applyChanges([after === null ? null : planChange(codexConfigPath(ctx), after)], ctx.dryRun)
    },
  },
  models: null,
  capabilities: ['headless'],
  browse: null,
  headless: {
    supports: ['prompt'],
    command: ({ prompt }) => ({ argv: codexExec(prompt) }),
    readResult: null,
    toolNames: null,
    streamed: null,
  },
  mailSort: promptOnlyMailSort({ label: 'Codex CLI', connectGuide: CODEX_MAIL_CONNECT_GUIDE, argv: codexExec, signInFix: CODEX_SIGN_IN_FIX }),
  whatIsLeft: (ctx) => (isWorkspaceLocal(ctx) ? [{ text: CODEX_TRUST_NOTE, atInstall: true }] : []),
}
