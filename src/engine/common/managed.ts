import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { z } from 'zod'
import { parseJsonOr } from './json'
import { readIfExists, sha256Hex, writePrivateFile } from './files'
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from './modes'
import { SHIPPED_TEXTS_DIGEST } from './shipped'

export const MANAGED_DIR = 'managed'
export const MANAGED_MANIFEST_FILE = 'manifest.json'
export const MANAGED_TEXTS_DIR = 'texts'
const TEXT_EXTENSION = '.txt'

export const AGENTS_BLOCK_START = '<!-- jobduck:start'
export const AGENTS_BLOCK_END = '<!-- jobduck:end -->'

export const MANAGED_REGIONS = ['file', 'agents-block'] as const
export type ManagedRegion = (typeof MANAGED_REGIONS)[number]

/** A file, or the Job Duck block of one, that Job Duck installs into a workspace or home. */
export interface ManagedText {
  path: string
  /** The managed part exactly as this build writes it: the whole file, or the block for `agents-block`. */
  text: string
  region: ManagedRegion
  private?: boolean
  /** The whole file to write from the file as it is now; the default writes `text` alone. */
  render?: (before: string | null) => string
  /** Whether a managed part is a text an earlier Job Duck build installed here, so a copy no manifest records is still unmodified. */
  shipped?: (part: string) => boolean
}

/** write: the file is missing or unmodified since Job Duck wrote it. record: it already holds the new text. merge: the user changed it. */
export type ManagedAction = 'write' | 'record' | 'merge' | 'none'

export interface ManagedOutcome {
  file: ManagedText
  action: ManagedAction
  before: string | null
  after: string
}

export interface ManagedMerge {
  path: string
  region: ManagedRegion
  /** The text Job Duck last installed there, or null when an older build installed it without recording it. */
  base: string | null
  current: string
  new: string
}

const Sha = z.string().regex(/^[0-9a-f]{64}$/)
const Region = z.enum(MANAGED_REGIONS)
const FileEntry = z.object({ region: Region, sha256: Sha, base: Sha })
const MergeEntry = z.object({ region: Region, base: Sha.nullable(), new: Sha })
const Manifest = z.object({
  files: z.record(z.string(), FileEntry).default(() => ({})),
  merges: z.record(z.string(), MergeEntry).default(() => ({})),
  workspaces: z.array(z.string()).default(() => []),
  fingerprint: z.string().nullable().default(null),
})
type Manifest = z.infer<typeof Manifest>
type FileEntry = z.infer<typeof FileEntry>
type MergeEntry = z.infer<typeof MergeEntry>

export const managedDir = (home: string) => join(home, MANAGED_DIR)
const manifestPath = (home: string) => join(managedDir(home), MANAGED_MANIFEST_FILE)
const textsDir = (home: string) => join(managedDir(home), MANAGED_TEXTS_DIR)
export const managedTextPath = (home: string, sha256: string) => join(textsDir(home), `${sha256}${TEXT_EXTENSION}`)

const emptyManifest = (): Manifest => Manifest.parse({})

function readManifest(home: string): Manifest {
  const parsed = Manifest.safeParse(parseJsonOr(readIfExists(manifestPath(home)) ?? null, {}))
  return parsed.success ? parsed.data : emptyManifest()
}

function referencedTexts(manifest: Manifest): Set<string> {
  return new Set([
    ...Object.values(manifest.files).map((entry) => entry.base),
    ...Object.values(manifest.merges).flatMap((entry) => (entry.base === null ? [entry.new] : [entry.base, entry.new])),
  ])
}

function saveManifest(home: string, manifest: Manifest): void {
  mkdirSync(textsDir(home), { recursive: true, mode: PRIVATE_DIR_MODE })
  writePrivateFile(manifestPath(home), `${JSON.stringify(manifest, null, 2)}\n`)
  const kept = referencedTexts(manifest)
  for (const name of readdirSync(textsDir(home))) {
    if (name.endsWith(TEXT_EXTENSION) && !kept.has(name.slice(0, -TEXT_EXTENSION.length))) rmSync(join(textsDir(home), name), { force: true })
  }
}

function storeText(home: string, text: string): string {
  const sha256 = sha256Hex(text)
  const path = managedTextPath(home, sha256)
  if (!existsSync(path)) {
    mkdirSync(textsDir(home), { recursive: true, mode: PRIVATE_DIR_MODE })
    writePrivateFile(path, text)
  }
  return sha256
}

const keyOf = (path: string) => resolve(path)

function agentsBlock(text: string): string | null {
  const start = text.indexOf(AGENTS_BLOCK_START)
  const end = start === -1 ? -1 : text.indexOf(AGENTS_BLOCK_END, start)
  return end === -1 ? null : text.slice(start, end + AGENTS_BLOCK_END.length)
}

/** The managed part of a file's text: the whole text, or its Job Duck block; null when the file or the block is missing. */
export function managedPart(region: ManagedRegion, fileText: string | null): string | null {
  if (fileText === null) return null
  return region === 'file' ? fileText : agentsBlock(fileText)
}

export function decideManaged(
  entry: FileEntry | undefined, queued: MergeEntry | undefined, text: string, current: string | null, shipped?: (part: string) => boolean,
): ManagedAction {
  const next = sha256Hex(text)
  if (current === null) return 'write'
  if (current === text) return entry?.sha256 === next && entry.base === next && queued === undefined ? 'none' : 'record'
  const now = sha256Hex(current)
  if (entry !== undefined && now === entry.base) return 'write'
  if (entry === undefined && shipped?.(current) === true) return 'write'
  if (entry !== undefined && now === entry.sha256 && entry.base === next) return 'none'
  if (queued !== undefined && queued.new === next && queued.base === (entry?.base ?? null)) return 'none'
  return 'merge'
}

const render = (file: ManagedText, before: string | null) => (file.render ?? (() => file.text))(before)

function writeManaged(file: ManagedText, content: string): void {
  if (file.private) {
    mkdirSync(dirname(file.path), { recursive: true, mode: PRIVATE_DIR_MODE })
    writePrivateFile(file.path, content)
  } else {
    mkdirSync(dirname(file.path), { recursive: true })
    writeFileSync(file.path, content)
  }
}

function applyOutcome(home: string, manifest: Manifest, outcome: ManagedOutcome): void {
  const { file, action } = outcome
  const key = keyOf(file.path)
  if (action === 'write') writeManaged(file, outcome.after)
  if (action === 'write' || action === 'record') {
    const sha256 = storeText(home, file.text)
    manifest.files[key] = { region: file.region, sha256, base: sha256 }
    delete manifest.merges[key]
  }
  if (action === 'merge') {
    manifest.merges[key] = { region: file.region, base: manifest.files[key]?.base ?? null, new: storeText(home, file.text) }
  }
  if (file.private && action !== 'merge' && existsSync(file.path)) chmodSync(file.path, PRIVATE_FILE_MODE)
}

/**
 * Installs each managed file without losing the user's edits: a missing or unmodified file gets the new text, a file
 * the user changed is kept and queued for the agent to merge. With dryRun nothing is written; the outcomes say what would be.
 */
export function syncManaged(home: string, files: readonly ManagedText[], { dryRun }: { dryRun: boolean }): ManagedOutcome[] {
  const manifest = readManifest(home)
  const outcomes = files.map((file) => {
    const before = readIfExists(file.path) ?? null
    const key = keyOf(file.path)
    const action = decideManaged(manifest.files[key], manifest.merges[key], file.text, managedPart(file.region, before), file.shipped)
    return { file, action, before, after: action === 'write' ? render(file, before) : before ?? file.text }
  })
  if (dryRun || outcomes.every((outcome) => outcome.action === 'none' && !outcome.file.private)) return outcomes
  for (const outcome of outcomes) applyOutcome(home, manifest, outcome)
  saveManifest(home, manifest)
  return outcomes
}

export function pendingMerges(home: string): ManagedMerge[] {
  const manifest = readManifest(home)
  return Object.entries(manifest.merges).sort(([a], [b]) => a.localeCompare(b)).map(([path, entry]) => ({
    path,
    region: entry.region,
    base: entry.base === null ? null : managedTextPath(home, entry.base),
    current: path,
    new: managedTextPath(home, entry.new),
  }))
}

/** Records the merged file as it is now, with the new text as its base, so later updates neither overwrite nor re-queue it. */
export function markMerged(home: string, path: string): { path: string; sha256: string } {
  const manifest = readManifest(home)
  const key = keyOf(path)
  const queued = manifest.merges[key]
  if (queued === undefined) {
    const pending = Object.keys(manifest.merges)
    throw new Error(`no merge is pending for ${path}; pending: ${pending.length > 0 ? pending.join(', ') : 'none'}`)
  }
  const current = managedPart(queued.region, readIfExists(key) ?? null)
  if (current === null) {
    throw new Error(queued.region === 'file'
      ? `${path} does not exist; write the merged file first`
      : `${path} has no Job Duck block (${AGENTS_BLOCK_START} … ${AGENTS_BLOCK_END}); write the merged block first`)
  }
  const sha256 = sha256Hex(current)
  manifest.files[key] = { region: queued.region, sha256, base: queued.new }
  delete manifest.merges[key]
  saveManifest(home, manifest)
  return { path: key, sha256 }
}

export function managedWorkspaces(home: string): string[] {
  return readManifest(home).workspaces
}

export function recordManagedWorkspace(home: string, workspace: string): void {
  const manifest = readManifest(home)
  const key = resolve(workspace)
  if (manifest.workspaces.includes(key)) return
  manifest.workspaces.push(key)
  saveManifest(home, manifest)
}

/** A digest of every managed path and text this build would install and of the texts it knows were shipped, so a refresh can skip when nothing changed. */
export function managedFingerprint(files: readonly ManagedText[]): string {
  return sha256Hex([SHIPPED_TEXTS_DIGEST, ...files.map((file) => `${keyOf(file.path)}\0${file.region}\0${file.text}`).sort()].join('\0\0'))
}

export function managedFingerprintMatches(home: string, fingerprint: string): boolean {
  return readManifest(home).fingerprint === fingerprint
}

export function anyManagedFileMissing(files: readonly ManagedText[]): boolean {
  return files.some((file) => !existsSync(file.path))
}

export function recordManagedFingerprint(home: string, fingerprint: string): void {
  const manifest = readManifest(home)
  manifest.fingerprint = fingerprint
  saveManifest(home, manifest)
}
