// Usage: bun run shipped-texts
// Rewrites src/engine/common/shipped-texts.json with the SHA-256 of every version of each managed skill file and of the
// AGENTS.md block in this branch's git history, plus the working tree's, and of the flat home skill files and the host
// pointers to them that builds before the skill folders wrote. Run it after any change to prompts/skills/ or
// prompts/rules/AGENTS.md and commit the result: tests/managed.test.ts fails while this build's texts are missing from it.
import { writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { shippedAgentsHashes } from '../src/adapters/common/agents-file'
import { shippedLabelHashes } from '../src/adapters/common/workspace'
import type { ModelTiers } from '../src/adapters/host-adapter'
import { allAdapters } from '../src/adapters/registry'
import { TEMPLATES } from '../src/engine/common/assets'
import { sha256Hex } from '../src/engine/common/files'
import { installableSkillFiles, skillNames, skillOfLegacyFile } from '../src/engine/common/paths'
import {
  SHIPPED_TEXTS_SOURCE, shippedFlatSkillKey, shippedSkillKey, shippedSkillPointerKey,
} from '../src/engine/common/shipped'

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

/** A historical skill path's key: a file in a skill folder, or a flat skill file from before the folders. */
function skillKey(path: string, currentKeys: ReadonlySet<string>, currentSkills: ReadonlySet<string>): string | undefined {
  const source = SKILL_SOURCES.find((prefix) => path.startsWith(prefix))
  if (source === undefined) return undefined
  const inSource = path.slice(source.length)
  const flat = skillOfLegacyFile(inSource)
  if (flat !== null) return currentSkills.has(flat) ? shippedFlatSkillKey(flat) : undefined
  const [skill, ...rest] = inSource.split('/')
  const key = shippedSkillKey(skill!, rest.join('/'))
  return currentKeys.has(key) ? key : undefined
}

/** The flat skill files of one commit, by their file name (`cv.md`), as blob ids. */
function flatSkillBlobs(commit: string, cwd: string): Map<string, string> {
  const blobs = new Map<string, string>()
  for (const entry of lines(git(['ls-tree', commit, '--', ...SKILL_SOURCES], cwd))) {
    const [meta, path] = entry.split('\t') as [string, string]
    const [, type, blob] = meta.split(' ') as [string, string, string]
    if (type === 'blob' && skillOfLegacyFile(basename(path)) !== null) blobs.set(basename(path), blob)
  }
  return blobs
}

const POINTER_FUNCTION = 'skillPointers'
/** The functions an older build's pointer writer called that live beside it in the same source file. */
const POINTER_HELPERS = ['skillFrontMatter']
const VIRTUAL_SKILLS_DIR = '/skills'

/** The source file defining the pointer writer in one commit, as a blob id; null once the skill folders replaced it. */
function pointerSourceBlob(commit: string, cwd: string): string | null {
  const result = Bun.spawnSync(['git', 'grep', '-l', `function ${POINTER_FUNCTION}(`, commit, '--', '*.ts', ':(exclude)*tests/*'], { cwd, stdout: 'pipe' })
  const path = lines(result.stdout.toString())[0]?.slice(commit.length + 1)
  return path === undefined ? null : git(['rev-parse', `${commit}:${path}`], cwd).trim()
}

/** One top-level function's source: from its declaration to the closing brace at the start of a line. */
function functionSource(source: string, name: string): string {
  const declaration = source.search(new RegExp(`^(export )?function ${name}\\(`, 'm'))
  if (declaration === -1) throw new Error(`function ${name} not found in the pointer writer's source`)
  const end = source.indexOf('\n}', declaration)
  return source.slice(declaration, end + 2).replace(/^export /, '')
}

type PointerWriter = (dir: string, label: string, models: unknown) => Array<{ path: string; text: string }>

/**
 * The pointer writer as one older build's source defines it, run against that build's flat skill texts: its own code
 * renders each pointer, so this script copies no pointer text of its own.
 */
function loadPointerWriter(source: string, skills: Record<string, string>): PointerWriter {
  const code = [...POINTER_HELPERS, POINTER_FUNCTION].map((name) => functionSource(source, name)).join('\n')
  const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(code)
  const bindings = {
    join,
    SKILLS: skills,
    skillNames: () => Object.keys(skills).sort(),
    skillsDir: () => VIRTUAL_SKILLS_DIR,
    readFileSync: (path: string) => skills[basename(path, '.md')],
    planChange: (path: string, text: string) => ({ path, text }),
  }
  const factory = new Function('bindings', `const { ${Object.keys(bindings).join(', ')} } = bindings\n${js}\nreturn ${POINTER_FUNCTION}`)
  return factory(bindings) as PointerWriter
}

/** Older builds took a host's model tiers as a map or as a function of the tier; this value serves as both. */
const tiersArgument = (models: ModelTiers | null) => models === null ? null : Object.assign((tier: keyof ModelTiers) => models[tier], models)

/** The hashes of every pointer each older build wrote into a host's skills folder, for every host's model tiers. */
function historicalPointerHashes(cwd: string, current: ReadonlySet<string>): Array<[key: string, hashes: string[]]> {
  const found: Array<[string, string[]]> = []
  const tierSets = [...new Map(allAdapters().map((adapter) => [JSON.stringify(adapter.models), adapter.models])).values()]
  const seen = new Set<string>()
  for (const commit of lines(git(['rev-list', 'HEAD'], cwd))) {
    const flat = flatSkillBlobs(commit, cwd)
    if (flat.size === 0) continue
    const writer = pointerSourceBlob(commit, cwd)
    if (writer === null) continue
    const id = [writer, ...[...flat].map(([file, blob]) => `${file}:${blob}`).sort()].join(' ')
    if (seen.has(id)) continue
    seen.add(id)
    const skills = Object.fromEntries([...flat].map(([file, blob]) => [basename(file, '.md'), git(['cat-file', 'blob', blob], cwd)]))
    const pointers = loadPointerWriter(git(['cat-file', 'blob', writer], cwd), skills)
    for (const models of tierSets) {
      const render = (label: string) =>
        new Map(pointers(VIRTUAL_SKILLS_DIR, label, tiersArgument(models)).map((pointer) => [basename(dirname(pointer.path)), pointer.text]))
      for (const skill of render(VIRTUAL_SKILLS_DIR).keys()) {
        if (current.has(skill)) found.push([shippedSkillPointerKey(skill), shippedLabelHashes((label) => render(label).get(skill)!)])
      }
    }
  }
  return found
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
  const currentNames = new Set(skillNames())
  for (const [key, values] of historicalPointerHashes(cwd, currentNames)) add(key, values)

  for (const [blob, path] of historicalBlobs(cwd)) {
    const text = git(['cat-file', 'blob', blob], cwd)
    if (AGENTS_SOURCES.includes(path)) {
      const shipped = shippedAgentsHashes(text)
      add(shipped.key, shipped.hashes)
      continue
    }
    const key = skillKey(path, currentKeys, currentNames)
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
