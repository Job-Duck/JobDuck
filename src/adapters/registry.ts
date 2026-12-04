import { claudeCode } from './claude-code'
import { codex } from './codex'
import { gemini } from './gemini'
import type { HostAdapter, HostContext } from './host-adapter'
import type { HostDirectory } from '../engine/common/host-directory'

const ADAPTERS = [claudeCode, codex, gemini] as const
const FALLBACK_ADAPTER = claudeCode

export type HostId = (typeof ADAPTERS)[number]['id']

export const HOST_IDS = ADAPTERS.map((adapter) => adapter.id) as unknown as readonly [HostId, ...HostId[]]

export const FALLBACK_HOST_ID: HostId = FALLBACK_ADAPTER.id

export function allAdapters(): Array<HostAdapter<HostId>> {
  return [...ADAPTERS]
}

export function adapterById(id: string): HostAdapter<HostId> {
  const adapter = allAdapters().find((candidate) => candidate.id === id)
  if (!adapter) throw new Error(`unknown host "${id}" (expected one of ${HOST_IDS.join(', ')})`)
  return adapter
}

export function detectedAdapters(ctx: HostContext): Array<HostAdapter<HostId>> {
  return allAdapters().filter((adapter) => adapter.detect(ctx))
}

/** The first host registered for the workspace (its MCP entry is in place), else the fallback host. */
export function defaultHostId(ctx: HostContext): HostId {
  return allAdapters().find((adapter) => {
    try {
      return adapter.install.isRegistered(ctx)
    } catch {
      return false
    }
  })?.id ?? FALLBACK_HOST_ID
}

export const HOST_DIRECTORY: HostDirectory = {
  ids: HOST_IDS,
  defaultHostId: (location) => defaultHostId({ ...location, dryRun: true }),
  headlessArgv: (hostId, prompt) => adapterById(hostId).headless.command({ prompt }).argv,
}
