import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Json } from '../helpers'

export interface ToolResult { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: unknown }

export type ToolArgs = Record<string, unknown>

export interface ToolCaller {
  call(name: string, args?: ToolArgs): Promise<ToolResult>
  data<T = Record<string, Json>>(name: string, args?: ToolArgs): Promise<T>
}

export function toolCaller(client: () => Client): ToolCaller {
  const call = async (name: string, args: ToolArgs = {}): Promise<ToolResult> =>
    (await client().callTool({ name, arguments: args })) as ToolResult
  const data = async <T = Record<string, Json>>(name: string, args: ToolArgs = {}): Promise<T> => {
    const result = await call(name, args)
    if (result.isError) throw new Error(`${name} failed: ${result.content[0]?.text}`)
    return JSON.parse(result.content[0]!.text) as T
  }
  return { call, data }
}
