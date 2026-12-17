import { resolve } from 'node:path'
import { type BinaryIdentity, STABLE_BINARY, binaryIdentity } from '../../engine/common/binary'
import type { HostContext } from '../host-adapter'

export const TOOL_SERVER_NAME = STABLE_BINARY

export interface McpServerEntry {
  command: string
  args: string[]
  env?: { JOBDUCK_HOME: string } & Record<string, string>
}

export const toolServerName = (identity: BinaryIdentity = binaryIdentity()): string => identity.name

/** Whether a tool server's name is one some Job Duck binary registers: several may be installed side by side. */
export const isJobDuckToolServer = (server: string): boolean =>
  server === TOOL_SERVER_NAME || server.startsWith(`${TOOL_SERVER_NAME}-`)

export const toolServerCommand = (identity: BinaryIdentity = binaryIdentity()): McpServerEntry =>
  ({ command: identity.name, args: ['mcp'] })

export const contextBinary = (ctx: Pick<HostContext, 'binary'>): BinaryIdentity => ctx.binary ?? binaryIdentity()

export function mcpServer(ctx: HostContext): McpServerEntry {
  return { ...toolServerCommand(contextBinary(ctx)), env: { JOBDUCK_HOME: resolve(ctx.home) } }
}
