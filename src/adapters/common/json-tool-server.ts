import { readText } from './files'
import type { McpServerEntry } from './tool-server'

export function readJsonObject(path: string): Record<string, unknown> {
  const text = readText(path)
  if (text === null || text.trim() === '') return {}
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${path} is not a JSON object`)
  }
  return parsed as Record<string, unknown>
}

export function mergeMcpServersJson(path: string, name: string, server: McpServerEntry): string {
  const config = readJsonObject(path)
  const existing = config.mcpServers
  const servers = typeof existing === 'object' && existing !== null && !Array.isArray(existing)
    ? (existing as Record<string, unknown>)
    : {}
  return `${JSON.stringify({ ...config, mcpServers: { ...servers, [name]: server } }, null, 2)}\n`
}

export function hasJsonMcpServer(path: string, name: string): boolean {
  try {
    const servers = readJsonObject(path).mcpServers
    return typeof servers === 'object' && servers !== null && name in servers
  } catch {
    return false
  }
}
