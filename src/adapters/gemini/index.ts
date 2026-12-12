import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { agentsBlockText } from '../common/agents-file'
import { planChange } from '../common/files'
import { applyInstall } from '../common/managed'
import { promptOnlyMailSort } from '../common/mail-sort'
import { hasJsonMcpServer, mergeMcpServersJson, unregisterJsonMcpServer } from '../common/json-tool-server'
import { onPath } from '../common/path-lookup'
import { contextBinary, mcpServer, toolServerName } from '../common/tool-server'
import { isWorkspaceLocal, userHomeOf } from '../common/workspace'
import type { FileChange, HostAdapter, HostContext } from '../host-adapter'

export const GEMINI_MAIL_CONNECT_GUIDE = {
  url: 'https://geminicli.com/docs/tools/mcp-server/',
  steps: 'Add your mail server under mcpServers in settings.json, then add a policy allow rule for its tools so unattended runs can use them.',
} as const

export const GEMINI_SIGN_IN_FIX = 'Run gemini in a terminal and sign in, then try again.'

const geminiPrompt = (prompt: string) => ['gemini', '-p', prompt]

const globalSettingsJson = (ctx: HostContext) => join(userHomeOf(ctx), '.gemini', 'settings.json')
const settingsJson = (ctx: HostContext) =>
  isWorkspaceLocal(ctx) ? join(ctx.workspace, '.gemini', 'settings.json') : globalSettingsJson(ctx)

function geminiMdPointer(ctx: HostContext): FileChange | null {
  const path = join(ctx.workspace, 'GEMINI.md')
  return existsSync(path) ? null : planChange(path, 'See AGENTS.md\n')
}

export const gemini: HostAdapter<'gemini'> = {
  id: 'gemini',
  label: 'Gemini CLI',
  detect: (ctx) =>
    existsSync(globalSettingsJson(ctx)) || existsSync(settingsJson(ctx)) || onPath('gemini', ctx.pathEnv),
  install: {
    configPath: settingsJson,
    isRegistered: (ctx) => hasJsonMcpServer(settingsJson(ctx), toolServerName(contextBinary(ctx))),
    register: (ctx) =>
      applyInstall(ctx, [
        planChange(settingsJson(ctx), mergeMcpServersJson(settingsJson(ctx), toolServerName(contextBinary(ctx)), mcpServer(ctx))),
        agentsBlockText(ctx),
        geminiMdPointer(ctx),
      ]),
    managedFiles: (ctx) => [agentsBlockText(ctx)],
    unregister: (ctx) => unregisterJsonMcpServer(settingsJson(ctx), toolServerName(contextBinary(ctx)), ctx.dryRun),
  },
  models: null,
  capabilities: ['headless'],
  browse: null,
  headless: {
    supports: ['prompt'],
    command: ({ prompt }) => ({ argv: geminiPrompt(prompt) }),
    readResult: null,
    toolNames: null,
    streamed: null,
  },
  mailSort: promptOnlyMailSort({ label: 'Gemini CLI', connectGuide: GEMINI_MAIL_CONNECT_GUIDE, argv: geminiPrompt, signInFix: GEMINI_SIGN_IN_FIX }),
  whatIsLeft: () => [],
}
