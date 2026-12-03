import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { TEMPLATES } from '../../engine/common/assets'
import type { FileChange, HostContext } from '../host-adapter'
import { planChange, readText } from './files'
import { homeLabel } from './workspace'

const AGENTS_START = '<!-- jobduck:start'
const AGENTS_END = '<!-- jobduck:end -->'
const LEGACY_AGENTS_SHA256 = new Set(['8a7cfdd54c987a9705a64eb83d8d2f814e62e0dbd53af19a9e7a2d89d5a4273a'])

const HOME_PLACEHOLDER = '{{home}}'

export function mergeAgentsMd(before: string | null, label: string): string {
  const block = TEMPLATES['AGENTS.md']!.split(HOME_PLACEHOLDER).join(label)
  if (before === null || before.trim() === '') return block
  if (LEGACY_AGENTS_SHA256.has(createHash('sha256').update(before).digest('hex'))) return block
  const start = before.indexOf(AGENTS_START)
  const end = start === -1 ? -1 : before.indexOf(AGENTS_END, start)
  if (end === -1) return `${before.replace(/\n*$/, '')}\n\n${block}`
  return `${before.slice(0, start)}${block.trimEnd()}${before.slice(end + AGENTS_END.length)}`
}

export function agentsPointer(ctx: HostContext): FileChange | null {
  const path = join(ctx.workspace, 'AGENTS.md')
  return planChange(path, mergeAgentsMd(readText(path), homeLabel(ctx)))
}
