import { join } from 'node:path'
import { SKILL_FILE } from '../../engine/common/assets'
import { installableSkillFiles, skillNames } from '../../engine/common/paths'
import type { FileChange, ModelTier, ModelTiers } from '../host-adapter'
import { planChange } from './files'
import { FRONT_MATTER, frontMatterError, skillFrontMatter } from '../../engine/common/skill-front-matter'

export { SKILL_KEYS, type SkillFrontMatter, skillFrontMatter } from '../../engine/common/skill-front-matter'

function withModelTiers(text: string, models: ModelTiers): string {
  const { metadata } = skillFrontMatter(text)
  const lines: string[] = []
  if (metadata.model !== undefined) {
    if (!(metadata.model in models)) frontMatterError(`metadata.model must be one of ${Object.keys(models).join(', ')}, got ${metadata.model}`)
    lines.push(`model: ${models[metadata.model as ModelTier]}`)
  }
  if (metadata.effort !== undefined) lines.push(`effort: ${metadata.effort}`)
  if (lines.length === 0) return text
  const close = FRONT_MATTER.exec(text)![0].lastIndexOf('---')
  return `${text.slice(0, close)}${lines.join('\n')}\n${text.slice(close)}`
}

export function skillFolders(dir: string, models: ModelTiers | null): Array<FileChange | null> {
  return skillNames().flatMap((name) => installableSkillFiles(name).map(([file, text]) =>
    planChange(join(dir, name, file), models && file === SKILL_FILE ? withModelTiers(text, models) : text)))
}
