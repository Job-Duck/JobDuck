// Usage: bun run shipped-texts
// Rewrites src/engine/common/shipped-texts.json with the SHA-256 of every version of each managed skill file and of the
// AGENTS.md block in this branch's git history, plus the working tree's. Run it after any change to prompts/skills/ or
// prompts/rules/AGENTS.md and commit the result: tests/managed.test.ts fails while this build's texts are missing from it.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { shippedAgentsHashes } from '../src/adapters/common/agents-file'
import { TEMPLATES } from '../src/engine/common/assets'
import { sha256Hex } from '../src/engine/common/files'
import { installableSkillFiles, skillNames } from '../src/engine/common/paths'
import { SHIPPED_TEXTS_SOURCE, shippedSkillKey } from '../src/engine/common/shipped'

/** Where each managed text lived in the history: skill folders keyed by their path inside the folder, and the AGENTS.md template. */
const SKILL_SOURCES = ['prompts/skills/', 'framework/skills/']
const AGENTS_SOURCES = ['prompts/rules/AGENTS.md', 'framework/templates/AGENTS.md']

function git(args: string[], cwd: string): string {
  const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.toString().trim()}`)
  return result.stdout.toString()
}

const lines = (text: string) => text.split('\n').filter((line) => line !== '')

/** Every distinct blob under the sources in any commit reachable from HEAD, with one path it had. */
function historicalBlobs(cwd: string): Map<string, string> {
  if (git(['rev-parse', '--is-shallow-repository'], cwd).trim() === 'true') {
    throw new Error('the clone is shallow; run git fetch --unshallow so every shipped version is in the history')
  }
  const sources = [...SKILL_SOURCES, ...AGENTS_SOURCES]
  const blobs = new Map<string, string>()
  for (const commit of lines(git(['rev-list', 'HEAD', '--', ...sources], cwd))) {
    for (const entry of lines(git(['ls-tree', '-r', commit, '--', ...sources], cwd))) {
      const [meta, path] = entry.split('\t') as [string, string]
      const blob = meta.split(' ')[2]!
      if (!blobs.has(blob)) blobs.set(blob, path)
    }
  }
  return blobs
}

function skillKey(path: string, current: ReadonlySet<string>): string | undefined {
  const source = SKILL_SOURCES.find((prefix) => path.startsWith(prefix))
  if (source === undefined) return undefined
  const [skill, ...rest] = path.slice(source.length).split('/')
  const key = shippedSkillKey(skill!, rest.join('/'))
  return current.has(key) ? key : undefined
}

/** The shipped-text hashes by key: past versions from the git history at cwd and this build's embedded texts. */
export function collectShippedTexts(cwd: string): Record<string, string[]> {
  const hashes = new Map<string, Set<string>>()
  const add = (key: string, values: Iterable<string>) => {
    const set = hashes.get(key) ?? new Set<string>()
    for (const value of values) set.add(value)
    hashes.set(key, set)
  }
  const currentSkills = skillNames().flatMap((name) => installableSkillFiles(name).map(([file, text]) => [shippedSkillKey(name, file), text] as const))
  const currentKeys = new Set(currentSkills.map(([key]) => key))
  for (const [key, text] of currentSkills) add(key, [sha256Hex(text)])
  const agents = shippedAgentsHashes(TEMPLATES['AGENTS.md']!)
  add(agents.key, agents.hashes)

  for (const [blob, path] of historicalBlobs(cwd)) {
    const text = git(['cat-file', 'blob', blob], cwd)
    if (AGENTS_SOURCES.includes(path)) {
      const shipped = shippedAgentsHashes(text)
      add(shipped.key, shipped.hashes)
      continue
    }
    const key = skillKey(path, currentKeys)
    if (key !== undefined) add(key, [sha256Hex(text)])
  }
  return Object.fromEntries([...hashes].sort(([a], [b]) => a.localeCompare(b)).map(([key, set]) => [key, [...set].sort()]))
}

if (import.meta.main) {
  const root = join(import.meta.dir, '..')
  const data = collectShippedTexts(root)
  writeFileSync(join(root, SHIPPED_TEXTS_SOURCE), `${JSON.stringify(data, null, 2)}\n`)
  const total = Object.values(data).reduce((sum, list) => sum + list.length, 0)
  console.log(`wrote ${total} hashes for ${Object.keys(data).length} managed texts to ${SHIPPED_TEXTS_SOURCE}`)
}
