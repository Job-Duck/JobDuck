import { join } from 'node:path'
import { TEMPLATES } from '../../engine/common/assets'
import { AGENTS_BLOCK_END, AGENTS_BLOCK_START, type ManagedRegion, type ManagedText, managedPart } from '../../engine/common/managed'
import { SHIPPED_AGENTS_BLOCK, SHIPPED_AGENTS_FILE, wasShipped } from '../../engine/common/shipped'
import type { HostContext } from '../host-adapter'
import { HOME_PLACEHOLDER, homeLabel, normalizeHomeLabel, shippedLabelHashes } from './workspace'

const REGION: ManagedRegion = 'agents-block'

const renderAgents = (template: string, label: string) => template.split(HOME_PLACEHOLDER).join(label)

const agentsBlock = (label: string) => renderAgents(TEMPLATES['AGENTS.md']!, label)

/** The shipped-text key and hashes of one version of the AGENTS.md template: its block, or the whole file before the block markers. */
export function shippedAgentsHashes(template: string): { key: string; hashes: string[] } {
  const hasBlock = managedPart(REGION, template) !== null
  const key = hasBlock ? SHIPPED_AGENTS_BLOCK : SHIPPED_AGENTS_FILE
  const hashes = shippedLabelHashes((label) => {
    const rendered = renderAgents(template, label)
    return hasBlock ? managedPart(REGION, rendered)! : rendered
  })
  return { key, hashes }
}

const wasShippedAgents = (key: string, text: string, label: string) => wasShipped(key, normalizeHomeLabel(text, label))

export function mergeAgentsMd(before: string | null, label: string): string {
  const block = agentsBlock(label)
  if (before === null || before.trim() === '') return block
  if (wasShippedAgents(SHIPPED_AGENTS_FILE, before, label)) return block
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
    text: managedPart(REGION, agentsBlock(label))!,
    region: REGION,
    render: (before) => mergeAgentsMd(before, label),
    shipped: (part) => wasShippedAgents(SHIPPED_AGENTS_BLOCK, part, label),
  }
}
