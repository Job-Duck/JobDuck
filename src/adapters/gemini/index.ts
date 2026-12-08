import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { agentsPointer } from '../common/agents-file'
import { applyChanges, planChange } from '../common/files'
import { hasJsonMcpServer, mergeMcpServersJson, unregisterJsonMcpServer } from '../common/json-tool-server'
import { onPath } from '../common/path-lookup'
import { contextBinary, mcpServer, toolServerName } from '../common/tool-server'
import { isWorkspaceLocal, userHomeOf } from '../common/workspace'
import type { FileChange, HostAdapter, HostContext } from '../host-adapter'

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
      applyChanges([
        planChange(settingsJson(ctx), mergeMcpServersJson(settingsJson(ctx), toolServerName(contextBinary(ctx)), mcpServer(ctx))),
        agentsPointer(ctx),
        geminiMdPointer(ctx),
      ], ctx.dryRun),
    unregister: (ctx) => unregisterJsonMcpServer(settingsJson(ctx), toolServerName(contextBinary(ctx)), ctx.dryRun),
  },
  models: null,
  capabilities: ['headless'],
  browse: null,
  headless: {
    supports: ['prompt'],
    command: ({ prompt }) => ({ argv: ['gemini', '-p', prompt] }),
    readResult: null,
    toolNames: null,
    streamed: null,
  },
  whatIsLeft: () => [],
}
