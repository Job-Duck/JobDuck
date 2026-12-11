import { join } from 'node:path'
import { TEMPLATES } from '../../engine/common/assets'
import { sha256Hex } from '../../engine/common/files'
import { AGENTS_BLOCK_END, AGENTS_BLOCK_START, type ManagedText, managedPart } from '../../engine/common/managed'
import type { HostContext } from '../host-adapter'
import { homeLabel } from './workspace'

const LEGACY_AGENTS_SHA256 = new Set(['8a7cfdd54c987a9705a64eb83d8d2f814e62e0dbd53af19a9e7a2d89d5a4273a'])

const HOME_PLACEHOLDER = '{{home}}'

const agentsBlock = (label: string) => TEMPLATES['AGENTS.md']!.split(HOME_PLACEHOLDER).join(label)

export function mergeAgentsMd(before: string | null, label: string): string {
  const block = agentsBlock(label)
  if (before === null || before.trim() === '') return block
  if (LEGACY_AGENTS_SHA256.has(sha256Hex(before))) return block
  const start = before.indexOf(AGENTS_BLOCK_START)
  const end = start === -1 ? -1 : before.indexOf(AGENTS_BLOCK_END, start)
  if (end === -1) return `${before.replace(/\n*$/, '')}\n\n${block}`
  return `${before.slice(0, start)}${block.trimEnd()}${before.slice(end + AGENTS_BLOCK_END.length)}`
}

/** The Job Duck block of the workspace AGENTS.md; text outside the block is never managed. */
export function agentsBlockText(ctx: HostContext): ManagedText {
  const label = homeLabel(ctx)
  return {
    path: join(ctx.workspace, 'AGENTS.md'),
    text: managedPart('agents-block', agentsBlock(label))!,
    region: 'agents-block',
    render: (before) => mergeAgentsMd(before, label),
  }
}
