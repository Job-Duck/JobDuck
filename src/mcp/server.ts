import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { type Db, openDb } from '../engine/db/client'
import { runSourceFromEnv } from '../engine/db/fact-drafts'
import { migrate } from '../engine/db/migrate'
import { importLegacyProfile } from '../engine/db/profile-migration'
import { type FetchLike, PACKAGE_VERSION } from '../engine/sources/freehire/client'
import { onboardingStatus, serverInstructions, workspaceOf } from '../engine/onboarding/status'
import { dbPath, ensureHome, jobduckHome } from '../engine/common/paths'
import type { LookupLike } from '../engine/posting/fetch'
import { registerTools } from './tools'

export interface CreateServerOptions {
  home?: string
  workspace?: string
  fetch?: FetchLike
  lookup?: LookupLike
  db?: Db
  sleep?: (ms: number) => Promise<void>
  env?: NodeJS.ProcessEnv
  now?: () => Date
}

export interface JobduckServer {
  server: McpServer
  close(): Promise<void>
}

export const log = (message: string) => {
  process.stderr.write(`[jobduck] ${message}\n`)
}

export function startupInstructions(db: Db, home: string, workspace: string): string | undefined {
  try {
    return serverInstructions(onboardingStatus(db, home, workspace))
  } catch (error) {
    log(`onboarding status unavailable: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

export function createServer(options: CreateServerOptions = {}): JobduckServer {
  const home = options.home ?? jobduckHome()
  ensureHome(home)
  const ownsDb = options.db === undefined
  const db = options.db ?? openDb(dbPath(home))
  migrate(db)
  importLegacyProfile(db, home)
  const workspace = options.workspace ?? workspaceOf(home)
  const instructions = startupInstructions(db, home, workspace)
  const server = new McpServer({ name: 'jobduck', version: PACKAGE_VERSION }, instructions ? { instructions } : undefined)
  registerTools(server, { db, home, workspace, fetch: options.fetch, lookup: options.lookup, sleep: options.sleep,
    runSource: runSourceFromEnv(options.env ?? process.env), now: options.now,
  })
  let closed = false
  return {
    server,
    close: async () => {
      if (closed) return
      closed = true
      await server.close()
      if (ownsDb) db.close()
    },
  }
}
