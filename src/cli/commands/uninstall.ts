import { existsSync, renameSync, rmSync } from 'node:fs'
import { basename } from 'node:path'
import { allAdapters } from '../../adapters/registry'
import { userHomeOf } from '../../adapters/common/workspace'
import type { HostContext } from '../../adapters/host-adapter'
import { type BinaryIdentity, binaryIdentity, opensStoreCopy } from '../../engine/common/binary'
import { discoverHome, resolveWorkspace, storePath } from '../../engine/common/paths'

export interface UninstallOptions {
  workspace?: string
  binary?: BinaryIdentity
  execPath?: string
  platform?: NodeJS.Platform
  userHome?: string
  pathEnv?: string
  out?: (line: string) => void
  err?: (line: string) => void
}

const SQLITE_SIDE_FILES = ['', '-wal', '-shm']

const runsAs = (execPath: string, identity: BinaryIdentity) => basename(execPath).replace(/\.exe$/i, '') === identity.name

function removeBinary(execPath: string, platform: NodeJS.Platform, out: (line: string) => void): void {
  if (!existsSync(execPath)) {
    out(`no binary at ${execPath}`)
    return
  }
  if (platform === 'win32') {
    const old = `${execPath}.old`
    rmSync(old, { force: true })
    renameSync(execPath, old)
    out(`moved ${execPath} to ${old}: Windows cannot delete a running program, so delete ${old} once this command exits`)
    return
  }
  rmSync(execPath)
  out(`removed ${execPath}`)
}

function removeStoreCopy(home: string, identity: BinaryIdentity, out: (line: string) => void): void {
  const copy = storePath(home, identity)
  const present = SQLITE_SIDE_FILES.map((suffix) => `${copy}${suffix}`).filter((path) => existsSync(path))
  for (const path of present) rmSync(path, { force: true })
  out(present.length > 0 ? `removed the store copy ${copy}` : `no store copy at ${copy}`)
}

/** Removes a branch or local build: its tool-server entries, its store copy and the binary itself; the real store is never touched. */
export function runUninstall(options: UninstallOptions = {}): number {
  const out = options.out ?? ((line: string) => console.log(line))
  const err = options.err ?? ((line: string) => console.error(line))
  try {
    const identity = options.binary ?? binaryIdentity()
    if (!opensStoreCopy(identity)) {
      err(`${identity.name} uninstall refused: ${identity.name} opens your real store, shared by jobduck, jobduck-rc and jobduck-dev; only a branch or local build (jobduck-<branch>, jobduck-local) uninstalls itself. Delete the ${identity.name} binary by hand if you mean to.`)
      return 1
    }
    const userHome = userHomeOf({ userHome: options.userHome })
    const workspace = resolveWorkspace(options.workspace ?? process.cwd(), userHome)
    const home = discoverHome(workspace, userHome)
    if (home === undefined) {
      out(`no Job Duck home from ${workspace}: no tool-server entry or store copy to remove`)
    } else {
      const ctx: HostContext = { workspace, home, userHome: options.userHome, pathEnv: options.pathEnv, dryRun: false, binary: identity }
      for (const adapter of allAdapters()) {
        for (const change of adapter.install.unregister(ctx)) out(`removed the ${identity.name} tool server from ${change.path}`)
      }
      removeStoreCopy(home, identity, out)
    }
    const execPath = options.execPath ?? process.execPath
    if (runsAs(execPath, identity)) removeBinary(execPath, options.platform ?? process.platform, out)
    else out(`left ${execPath} in place: it is not the ${identity.name} binary`)
    return 0
  } catch (error) {
    err(`uninstall failed: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}
