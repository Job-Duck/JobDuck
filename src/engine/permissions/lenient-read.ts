import type { z } from 'zod'

export type KeyPath = string[]

/** A key whose stored value this version does not accept, read as its default instead. */
export interface SettingFallback {
  key: string
  value: unknown
  default: unknown
}

export interface LenientRead<T> {
  data: T
  fallbacks: Array<SettingFallback & { path: KeyPath }>
  ignored: KeyPath[]
}

/** Each pass drops what the last one rejected and newly checked defaults only fill gaps, so a few passes always settle. */
const MAX_PASSES = 8

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function valueAt(table: unknown, path: KeyPath): unknown {
  let node = table
  for (const key of path) {
    if (!isTable(node)) return undefined
    node = node[key]
  }
  return node
}

function deleteAt(table: Record<string, unknown>, path: KeyPath): void {
  const parent = valueAt(table, path.slice(0, -1))
  if (isTable(parent)) delete parent[path.at(-1)!]
}

export function setAt(table: Record<string, unknown>, path: KeyPath, value: unknown): void {
  const parent = valueAt(table, path.slice(0, -1))
  if (isTable(parent)) parent[path.at(-1)!] = value
}

/** A list item or a deeper part of a value is not a key of its own: the whole value falls back. */
function settingPath(path: readonly PropertyKey[]): KeyPath {
  const firstIndex = path.findIndex((segment) => typeof segment !== 'string')
  return (firstIndex === -1 ? path : path.slice(0, firstIndex)) as KeyPath
}

const sameKey = (a: KeyPath, b: KeyPath) => a.length === b.length && a.every((segment, index) => segment === b[index])

/**
 * Parses a settings table so that a known key holding a value the schema rejects reads as that key's default, and an
 * unknown key is ignored, instead of failing the whole file: a file written by a newer version still loads.
 */
export function lenientParse<T>(schema: z.ZodType<T>, raw: Record<string, unknown>): LenientRead<T> {
  const working = structuredClone(raw)
  const fallenBack: KeyPath[] = []
  const ignored: KeyPath[] = []
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const result = schema.safeParse(working)
    if (result.success) {
      const fallbacks = fallenBack.map((path) => ({
        path, key: path.join('.'), value: valueAt(raw, path), default: valueAt(result.data, path),
      }))
      return { data: result.data, fallbacks, ignored }
    }
    for (const issue of result.error.issues) {
      if (issue.code === 'unrecognized_keys') {
        for (const key of issue.keys) {
          const path = [...settingPath(issue.path), key]
          ignored.push(path)
          deleteAt(working, path)
        }
        continue
      }
      const path = settingPath(issue.path)
      if (path.length === 0) throw result.error
      if (!fallenBack.some((known) => sameKey(known, path))) fallenBack.push(path)
      deleteAt(working, path)
    }
  }
  return { data: schema.parse(working), fallbacks: [], ignored }
}

export function describeFallback(fallback: SettingFallback): string {
  const used = fallback.default === undefined ? 'leaving it unset' : `using the default ${JSON.stringify(fallback.default)}`
  return `${fallback.key} = ${JSON.stringify(fallback.value)} is not a value this version accepts; ${used}`
}
