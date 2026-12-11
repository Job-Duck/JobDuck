import { SKILL_FILE, SKILLS } from './assets'

export const SKILL_KEYS = ['name', 'description', 'compatibility', 'metadata'] as const

export interface SkillFrontMatter {
  fields: Record<string, string>
  metadata: Record<string, string>
}

export const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
const TOP_LEVEL = /^([A-Za-z][\w-]*):(?: (.*))?$/
const METADATA_ENTRY = /^ {2}([A-Za-z][\w.-]*):(?: (.*))?$/
const NON_STRING = /^(?:true|false|yes|no|on|off|null|~|[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?|0x[\da-fA-F]+|0o[0-7]+|[-+]?\.inf|\.nan)$/i
const PLAIN_START = /^(?:[[\]{}&*!|>%@`#,'"]|[-?:](?:\s|$))/

export function frontMatterError(message: string): never {
  throw new Error(`SKILL.md front matter: ${message}`)
}

function scalar(raw: string | undefined, key: string): string {
  const value = (raw ?? '').trim()
  if (value === '') frontMatterError(`${key} needs a value`)
  if (value.startsWith('"')) {
    if (value.length < 2 || !value.endsWith('"')) frontMatterError(`${key} has an unterminated double-quoted value`)
    try {
      return JSON.parse(value) as string
    } catch {
      return frontMatterError(`${key} has an invalid double-quoted value`)
    }
  }
  if (value.startsWith("'")) {
    const inner = value.slice(1, -1)
    if (value.length < 2 || !value.endsWith("'") || inner.replaceAll("''", '').includes("'")) {
      frontMatterError(`${key} has an invalid single-quoted value`)
    }
    return inner.replaceAll("''", "'")
  }
  if (PLAIN_START.test(value) || value.includes(': ') || value.includes(' #')) {
    frontMatterError(`${key} must be quoted: ${value}`)
  }
  if (NON_STRING.test(value)) frontMatterError(`${key} must be a string, got ${value}; quote it`)
  return value
}

/** Parses the Agent Skills front matter: top-level `key: value` lines and one `metadata:` map of strings, nothing else. */
export function skillFrontMatter(text: string, extraKeys: readonly string[] = []): SkillFrontMatter {
  const block = FRONT_MATTER.exec(text)?.[1]
  if (block === undefined) frontMatterError('the file must start with a --- block')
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
      if (!allowed.has(key)) frontMatterError(`unknown key ${key}; allowed: ${[...allowed].join(', ')}`)
      if (key in fields || (key === 'metadata' && sawMetadata)) frontMatterError(`${key} appears twice`)
      inMetadata = key === 'metadata'
      if (inMetadata) {
        if ((top[2] ?? '').trim() !== '') frontMatterError('metadata must be an indented block of key: value lines')
        sawMetadata = true
      } else {
        fields[key] = scalar(top[2], key)
      }
      continue
    }
    const entry = METADATA_ENTRY.exec(line)
    if (!inMetadata || !entry) frontMatterError(`unexpected line: ${line}`)
    const key = entry[1]!
    if (key in metadata) frontMatterError(`metadata.${key} appears twice`)
    metadata[key] = scalar(entry[2], `metadata.${key}`)
  }
  if (sawMetadata && Object.keys(metadata).length === 0) frontMatterError('metadata is empty')
  return { fields, metadata }
}

/** The MCP tools a shipped skill calls, from its `metadata.tools` front matter: the allowlist for a session running it. */
export function skillTools(name: string): string[] {
  const text = SKILLS[name]?.[SKILL_FILE]
  if (text === undefined) throw new Error(`no shipped skill named ${name}`)
  return (skillFrontMatter(text).metadata.tools ?? '').split(' ').filter(Boolean)
}
