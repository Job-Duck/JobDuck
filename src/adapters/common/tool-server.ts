import { resolve } from 'node:path'
import type { HostContext } from '../host-adapter'

export const TOOL_SERVER_NAME = 'jobduck'

export const MCP_SERVER = { command: 'jobduck', args: ['mcp'] }

export interface McpServerEntry {
  command: string
  args: string[]
  env?: { JOBDUCK_HOME: string }
}

export function mcpServer(ctx: HostContext): McpServerEntry {
  return { ...MCP_SERVER, env: { JOBDUCK_HOME: resolve(ctx.home) } }
}
