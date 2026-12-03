import { join } from 'node:path'
import { SKILLS } from '../../engine/common/assets'
import { skillNames } from '../../engine/common/paths'
import type { FileChange, ModelTier, ModelTiers } from '../host-adapter'
import { planChange } from './files'

export function skillFrontMatter(text: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const fields: Record<string, string> = {}
  for (const line of (match?.[1] ?? '').split(/\r?\n/)) {
    const field = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)
    if (field) fields[field[1]!] = field[2]!.replace(/^"(.*)"$/, '$1').trim()
  }
  return fields
}

export function skillPointers(dir: string, label: string, models: ModelTiers | null): Array<FileChange | null> {
  return skillNames().map((name) => {
    const { description = '', model, effort } = skillFrontMatter(SKILLS[name]!)
    const pointer = `jobduck-${name}`
    const tiers = models && model ? `model: ${models[model as ModelTier]}\n${effort ? `effort: ${effort}\n` : ''}` : ''
    return planChange(
      join(dir, pointer, 'SKILL.md'),
      `---\nname: ${pointer}\ndescription: ${JSON.stringify(description)}\n${tiers}---\n\nRead and follow \`${label}/skills/${name}.md\`.\n`,
    )
  })
}
