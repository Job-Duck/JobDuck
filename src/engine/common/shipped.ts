import { z } from 'zod'
import { SHIPPED_TEXT_HASHES } from './assets'
import { sha256Hex } from './files'

export const SHIPPED_TEXTS_SOURCE = 'src/engine/common/shipped-texts.json'
export const SHIPPED_AGENTS_BLOCK = 'agents-block'
/** A whole AGENTS.md from a build that wrote it without the Job Duck block markers. */
export const SHIPPED_AGENTS_FILE = 'agents-file'

export const shippedSkillKey = (skill: string, file: string) => `skills/${skill}/${file}`
/** A host's SKILL.md as builds before the skill folders wrote it: a pointer to the home's flat skill file. */
export const shippedSkillPointerKey = (skill: string) => `skill-pointers/${skill}`
/** A home skill as builds before the skill folders wrote it: one flat markdown file per skill. */
export const shippedFlatSkillKey = (skill: string) => `flat-skills/${skill}`

const ShippedTexts = z.record(z.string(), z.array(z.string().regex(/^[0-9a-f]{64}$/)))

const SHIPPED: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries(ShippedTexts.parse(SHIPPED_TEXT_HASHES)).map(([key, hashes]) => [key, new Set(hashes)]),
)

/** A digest of every shipped text this build knows, so a refresh runs again when the list grows. */
export const SHIPPED_TEXTS_DIGEST = sha256Hex(JSON.stringify(SHIPPED_TEXT_HASHES))

/** Whether some Job Duck build installed exactly this text under key, so a copy holding it carries no user edit. */
export function wasShipped(key: string, text: string): boolean {
  return SHIPPED.get(key)?.has(sha256Hex(text)) ?? false
}
