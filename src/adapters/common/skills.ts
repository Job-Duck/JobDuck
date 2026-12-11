import { join } from 'node:path'
import { SKILL_FILE } from '../../engine/common/assets'
import type { ManagedText } from '../../engine/common/managed'
import { installableSkillFiles, skillNames } from '../../engine/common/paths'
import type { ModelTier, ModelTiers } from '../host-adapter'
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

/** Every skill file a host loads from dir, with the host's model tiers added to SKILL.md when it has them. */
export function skillFolders(dir: string, models: ModelTiers | null): ManagedText[] {
  return skillNames().flatMap((name) => installableSkillFiles(name).map(([file, text]): ManagedText => ({
    path: join(dir, name, file),
    text: models && file === SKILL_FILE ? withModelTiers(text, models) : text,
    region: 'file',
  })))
}
