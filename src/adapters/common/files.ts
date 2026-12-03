import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { FileChange } from '../host-adapter'
import { unifiedDiff } from './diff'

export function readText(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null
}

export function planChange(path: string, after: string): FileChange | null {
  const before = readText(path)
  if (before === after) return null
  return { path, before, after, diff: unifiedDiff(path, before, after) }
}

export function applyChanges(changes: Array<FileChange | null>, dryRun: boolean): FileChange[] {
  const planned = changes.filter((change): change is FileChange => change !== null)
  if (!dryRun) {
    for (const change of planned) {
      mkdirSync(dirname(change.path), { recursive: true })
      writeFileSync(change.path, change.after)
    }
  }
  return planned
}
