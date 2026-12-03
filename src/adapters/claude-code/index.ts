import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { agentsPointer } from '../common/agents-file'
import { applyChanges, planChange, readText } from '../common/files'
import { hasJsonMcpServer, mergeMcpServersJson } from '../common/json-tool-server'
import { onPath } from '../common/path-lookup'
import { skillPointers } from '../common/skills'
import { mcpServer } from '../common/tool-server'
import { homeLabel, userHomeOf } from '../common/workspace'
import type { FileChange, HostAdapter, HostContext, ModelTiers } from '../host-adapter'
import { CLAUDE_BINARY, CLAUDE_BROWSE, claudeHeadless } from './headless'

export * from './headless'

function claudeMdPointer(ctx: HostContext): FileChange | null {
  const path = join(ctx.workspace, 'CLAUDE.md')
  const before = readText(path)
  if (before !== null && before.split(/\r?\n/).some((line) => line.trim() === '@AGENTS.md')) return null
  if (before === null || before === '') return planChange(path, '@AGENTS.md\n')
  return planChange(path, `${before}${before.endsWith('\n') ? '' : '\n'}\n@AGENTS.md\n`)
}

export const CLAUDE_MODELS: ModelTiers = { small: 'haiku', medium: 'sonnet', large: 'opus' }

export const BROWSER_SITE_PERMISSION_STEP =
  'In Claude in Chrome, allow each job site when it asks for permission to act on that site.'

const mcpJson = (ctx: HostContext) => join(ctx.workspace, '.mcp.json')

export const claudeCode: HostAdapter<'claude'> = {
  id: 'claude',
  label: 'Claude Code',
  detect: (ctx) =>
    existsSync(mcpJson(ctx)) || existsSync(join(userHomeOf(ctx), '.claude.json')) || onPath(CLAUDE_BINARY, ctx.pathEnv),
  install: {
    configPath: mcpJson,
    isRegistered: (ctx) => hasJsonMcpServer(mcpJson(ctx)),
    register: (ctx) =>
      applyChanges([
        planChange(mcpJson(ctx), mergeMcpServersJson(mcpJson(ctx), mcpServer(ctx))),
        agentsPointer(ctx),
        claudeMdPointer(ctx),
        ...skillPointers(join(ctx.workspace, '.claude', 'skills'), homeLabel(ctx), CLAUDE_MODELS),
      ], ctx.dryRun),
  },
  models: CLAUDE_MODELS,
  capabilities: ['browse', 'mail', 'headless', 'ask'],
  browse: CLAUDE_BROWSE,
  headless: claudeHeadless,
  whatIsLeft: () => [{ text: BROWSER_SITE_PERMISSION_STEP, atInstall: false }],
}
