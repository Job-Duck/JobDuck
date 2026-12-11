import { join } from 'node:path'
import { SKILL_FILE } from '../../engine/common/assets'
import type { ManagedText } from '../../engine/common/managed'
import { installableSkillFiles, skillNames } from '../../engine/common/paths'
import { shippedSkillKey, wasShipped } from '../../engine/common/shipped'
import type { ModelTier, ModelTiers } from '../host-adapter'
import { FRONT_MATTER, frontMatterError, skillFrontMatter } from '../../engine/common/skill-front-matter'

export { SKILL_KEYS, type SkillFrontMatter, skillFrontMatter } from '../../engine/common/skill-front-matter'

const TIER_LINE = /^(?:model|effort): /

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

/** The text before `withModelTiers` added its lines: the top-level model and effort lines closing the front matter are dropped. */
function withoutModelTiers(text: string): string {
  const match = FRONT_MATTER.exec(text)
  if (match === null) return text
  const close = match[0].lastIndexOf('---')
  const lines = text.slice(0, close).split('\n').slice(0, -1)
  while (lines.length > 1 && TIER_LINE.test(lines.at(-1)!)) lines.pop()
  return `${lines.join('\n')}\n${text.slice(close)}`
}

/** A host copy is shipped when it is this host's transform of a text an earlier build shipped. */
function shippedHostCopy(key: string, models: ModelTiers): (part: string) => boolean {
  return (part) => {
    const source = withoutModelTiers(part)
    if (!wasShipped(key, source)) return false
    try {
      return withModelTiers(source, models) === part
    } catch {
      return false
    }
  }
}

/** Every skill file a host loads from dir, with the host's model tiers added to SKILL.md when it has them. */
export function skillFolders(dir: string, models: ModelTiers | null): ManagedText[] {
  return skillNames().flatMap((name) => installableSkillFiles(name).map(([file, text]): ManagedText => {
    const key = shippedSkillKey(name, file)
    const tiered = models !== null && file === SKILL_FILE
    return {
      path: join(dir, name, file),
      text: tiered ? withModelTiers(text, models) : text,
      region: 'file',
      shipped: tiered ? shippedHostCopy(key, models) : (part) => wasShipped(key, part),
    }
  }))
}
