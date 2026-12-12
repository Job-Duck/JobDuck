import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { agentsBlockText } from '../common/agents-file'
import { planChange, readText } from '../common/files'
import { hasJsonMcpServer, mergeMcpServersJson, unregisterJsonMcpServer } from '../common/json-tool-server'
import { onPath } from '../common/path-lookup'
import { applyInstall } from '../common/managed'
import { skillFolders } from '../common/skills'
import { contextBinary, mcpServer, toolServerName } from '../common/tool-server'
import { homeLabel, userHomeOf } from '../common/workspace'
import type { FileChange, HostAdapter, HostContext } from '../host-adapter'
import { CLAUDE_BINARY, CLAUDE_BROWSE, claudeHeadless } from './headless'
import { claudeMailSort } from './mail-sort'
import { CLAUDE_EFFORTS, CLAUDE_MODEL_CHOICES, CLAUDE_MODELS } from './models'
import { claudeResumeCommand, listClaudeSessions } from './sessions'

export * from './headless'
export * from './mail-sort'
export * from './models'
export * from './sessions'

function claudeMdPointer(ctx: HostContext): FileChange | null {
  const path = join(ctx.workspace, 'CLAUDE.md')
  const before = readText(path)
  if (before !== null && before.split(/\r?\n/).some((line) => line.trim() === '@AGENTS.md')) return null
  if (before === null || before === '') return planChange(path, '@AGENTS.md\n')
  return planChange(path, `${before}${before.endsWith('\n') ? '' : '\n'}\n@AGENTS.md\n`)
}

export const BROWSER_SITE_PERMISSION_STEP =
  'In Claude in Chrome, allow each job site when it asks for permission to act on that site.'

const mcpJson = (ctx: HostContext) => join(ctx.workspace, '.mcp.json')
const claudeSkills = (ctx: HostContext) => skillFolders(join(ctx.workspace, '.claude', 'skills'), CLAUDE_MODELS, homeLabel(ctx))

export const claudeCode: HostAdapter<'claude'> = {
  id: 'claude',
  label: 'Claude Code',
  detect: (ctx) =>
    existsSync(mcpJson(ctx)) || existsSync(join(userHomeOf(ctx), '.claude.json')) || onPath(CLAUDE_BINARY, ctx.pathEnv),
  install: {
    configPath: mcpJson,
    isRegistered: (ctx) => hasJsonMcpServer(mcpJson(ctx), toolServerName(contextBinary(ctx))),
    register: (ctx) =>
      applyInstall(ctx, [
        planChange(mcpJson(ctx), mergeMcpServersJson(mcpJson(ctx), toolServerName(contextBinary(ctx)), mcpServer(ctx))),
        agentsBlockText(ctx),
        claudeMdPointer(ctx),
        ...claudeSkills(ctx),
      ]),
    managedFiles: (ctx) => [agentsBlockText(ctx), ...claudeSkills(ctx)],
    unregister: (ctx) => unregisterJsonMcpServer(mcpJson(ctx), toolServerName(contextBinary(ctx)), ctx.dryRun),
  },
  models: CLAUDE_MODELS,
  modelChoices: CLAUDE_MODEL_CHOICES,
  efforts: CLAUDE_EFFORTS,
  capabilities: ['browse', 'mail', 'headless', 'ask'],
  browse: CLAUDE_BROWSE,
  headless: claudeHeadless,
  mailSort: claudeMailSort,
  whatIsLeft: () => [{ text: BROWSER_SITE_PERMISSION_STEP, atInstall: false }],
  resumeCommand: claudeResumeCommand,
  listSessions: listClaudeSessions,
}
