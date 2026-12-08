import { join } from 'node:path'
import { SKILL_FILE } from '../../engine/common/assets'
import { installableSkillFiles, skillNames } from '../../engine/common/paths'
import type { FileChange, ModelTier, ModelTiers } from '../host-adapter'
import { planChange } from './files'

export const SKILL_KEYS = ['name', 'description', 'compatibility', 'metadata'] as const

export interface SkillFrontMatter {
  fields: Record<string, string>
  metadata: Record<string, string>
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
const TOP_LEVEL = /^([A-Za-z][\w-]*):(?: (.*))?$/
const METADATA_ENTRY = /^ {2}([A-Za-z][\w.-]*):(?: (.*))?$/
const NON_STRING = /^(?:true|false|yes|no|on|off|null|~|[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?|0x[\da-fA-F]+|0o[0-7]+|[-+]?\.inf|\.nan)$/i
const PLAIN_START = /^(?:[[\]{}&*!|>%@`#,'"]|[-?:](?:\s|$))/

function fail(message: string): never {
  throw new Error(`SKILL.md front matter: ${message}`)
}

function scalar(raw: string | undefined, key: string): string {
  const value = (raw ?? '').trim()
  if (value === '') fail(`${key} needs a value`)
  if (value.startsWith('"')) {
    if (value.length < 2 || !value.endsWith('"')) fail(`${key} has an unterminated double-quoted value`)
    try {
      return JSON.parse(value) as string
    } catch {
      return fail(`${key} has an invalid double-quoted value`)
    }
  }
  if (value.startsWith("'")) {
    const inner = value.slice(1, -1)
    if (value.length < 2 || !value.endsWith("'") || inner.replaceAll("''", '').includes("'")) {
      fail(`${key} has an invalid single-quoted value`)
    }
    return inner.replaceAll("''", "'")
  }
  if (PLAIN_START.test(value) || value.includes(': ') || value.includes(' #')) {
    fail(`${key} must be quoted: ${value}`)
  }
  if (NON_STRING.test(value)) fail(`${key} must be a string, got ${value}; quote it`)
  return value
}

/** Parses the Agent Skills front matter: top-level `key: value` lines and one `metadata:` map of strings, nothing else. */
export function skillFrontMatter(text: string, extraKeys: readonly string[] = []): SkillFrontMatter {
  const block = FRONT_MATTER.exec(text)?.[1]
  if (block === undefined) fail('the file must start with a --- block')
  const allowed = new Set<string>([...SKILL_KEYS, ...extraKeys])
  const fields: Record<string, string> = {}
  const metadata: Record<string, string> = {}
  let inMetadata = false
  let sawMetadata = false
  for (const line of block.split(/\r?\n/)) {
    if (line.trim() === '') continue
    const top = TOP_LEVEL.exec(line)
    if (top) {
      const key = top[1]!
      if (!allowed.has(key)) fail(`unknown key ${key}; allowed: ${[...allowed].join(', ')}`)
      if (key in fields || (key === 'metadata' && sawMetadata)) fail(`${key} appears twice`)
      inMetadata = key === 'metadata'
      if (inMetadata) {
        if ((top[2] ?? '').trim() !== '') fail('metadata must be an indented block of key: value lines')
        sawMetadata = true
      } else {
        fields[key] = scalar(top[2], key)
      }
      continue
    }
    const entry = METADATA_ENTRY.exec(line)
    if (!inMetadata || !entry) fail(`unexpected line: ${line}`)
    const key = entry[1]!
    if (key in metadata) fail(`metadata.${key} appears twice`)
    metadata[key] = scalar(entry[2], `metadata.${key}`)
  }
  if (sawMetadata && Object.keys(metadata).length === 0) fail('metadata is empty')
  return { fields, metadata }
}

function withModelTiers(text: string, models: ModelTiers): string {
  const { metadata } = skillFrontMatter(text)
  const lines: string[] = []
  if (metadata.model !== undefined) {
    if (!(metadata.model in models)) fail(`metadata.model must be one of ${Object.keys(models).join(', ')}, got ${metadata.model}`)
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
