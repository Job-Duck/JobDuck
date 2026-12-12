import { existsSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import type { Env } from '../../engine/common/deps'
import {
  type ManagedText, anyManagedFileMissing, managedFingerprint, managedFingerprintMatches, managedWorkspaces, recordManagedFingerprint, syncManaged,
} from '../../engine/common/managed'
import { HOME_DIR, homeSkillTexts, installSkills } from '../../engine/common/paths'
import type { FileChange, HostAdapter, HostContext } from '../host-adapter'
import { applyChanges } from './files'
import { unifiedDiff } from './diff'

export type InstallEntry = FileChange | ManagedText | null

const isManaged = (entry: FileChange | ManagedText): entry is ManagedText => 'region' in entry

/** Applies a host's install plan in order: plain changes as planned, managed files through the sync that keeps the user's edits. */
export function applyInstall(ctx: HostContext, entries: readonly InstallEntry[]): FileChange[] {
  const present = entries.filter((entry): entry is FileChange | ManagedText => entry !== null)
  const outcomes = new Map(syncManaged(ctx.home, present.filter(isManaged), { dryRun: ctx.dryRun }).map((outcome) => [outcome.file, outcome]))
  applyChanges(present.filter((entry): entry is FileChange => !isManaged(entry)), ctx.dryRun)
  return present.flatMap((entry): FileChange[] => {
    if (!isManaged(entry)) return [entry]
    const { action, before, after } = outcomes.get(entry)!
    if (action === 'write') return [{ path: entry.path, before, after, diff: unifiedDiff(entry.path, before, after) }]
    if (action !== 'merge') return []
    const proposed = entry.render?.(before) ?? entry.text
    return [{ path: entry.path, before, after: proposed, diff: unifiedDiff(entry.path, before, proposed), pendingMerge: true }]
  })
}

function dedupeByPath(files: ManagedText[]): ManagedText[] {
  const seen = new Set<string>()
  return files.filter((file) => !seen.has(resolve(file.path)) && seen.add(resolve(file.path)))
}

function isRegistered(adapter: HostAdapter, ctx: HostContext): boolean {
  try {
    return adapter.install.isRegistered(ctx)
  } catch {
    return false
  }
}

/** The managed files of every host registered in a workspace this home installed into, the home's own workspace included. */
export function workspaceManagedFiles(home: string, adapters: readonly HostAdapter[], env: Pick<Env, 'userHome' | 'pathEnv'> = {}): ManagedText[] {
  const workspaces = new Set(managedWorkspaces(home))
  if (basename(resolve(home)) === HOME_DIR) workspaces.add(dirname(resolve(home)))
  return dedupeByPath([...workspaces].filter((workspace) => existsSync(workspace)).flatMap((workspace) => {
    const ctx: HostContext = { workspace, home, userHome: env.userHome, pathEnv: env.pathEnv, dryRun: false }
    return adapters.filter((adapter) => isRegistered(adapter, ctx)).flatMap((adapter) => adapter.install.managedFiles(ctx))
  }))
}

/**
 * Brings every file Job Duck installed (the home's skills, each registered host's skill copies and the AGENTS.md block)
 * up to this build, keeping the user's edits queued for the agent to merge, and writes any that went missing.
 * Skips when this build already refreshed them and none is missing.
 */
export function refreshInstalledFiles(home: string, adapters: readonly HostAdapter[], env: Pick<Env, 'userHome' | 'pathEnv'> = {}): boolean {
  if (!existsSync(home)) return false
  const hostFiles = workspaceManagedFiles(home, adapters, env)
  const files = [...homeSkillTexts(home), ...hostFiles]
  const fingerprint = managedFingerprint(files)
  if (managedFingerprintMatches(home, fingerprint) && !anyManagedFileMissing(files)) return false
  installSkills(home)
  syncManaged(home, hostFiles, { dryRun: false })
  recordManagedFingerprint(home, fingerprint)
  return true
}
