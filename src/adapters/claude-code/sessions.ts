import { join } from 'node:path'
import { BYTES_PER_KIB } from '../../engine/common/bytes'
import { nodeSessionFiles } from '../common/session-files'
import { inFolderCommand } from '../common/shell-command'
import { userHomeOf } from '../common/workspace'
import type { HostSession, SessionEntryPoint, SessionListOptions } from '../host-adapter'
import { CLAUDE_BINARY, CLAUDE_FLAGS } from './headless'

export const CLAUDE_PROJECTS_DIR = join('.claude', 'projects')
export const DEFAULT_SESSION_LIMIT = 20
const SESSION_HEAD_KIB = 64
export const SESSION_HEAD_BYTES = SESSION_HEAD_KIB * BYTES_PER_KIB
export const SESSION_TITLE_CHARS = 80
export const UNTITLED_SESSION = 'Untitled Session'

const SESSION_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i
const COMMAND_WRAPPER = /^\s*</

const ENTRY_POINTS: Record<string, SessionEntryPoint> = {
  'cli': 'terminal',
  'claude-desktop': 'desktop',
  'sdk-cli': 'dashboard',
  'sdk-ts': 'dashboard',
}

/** Claude Code's folder for a working directory under ~/.claude/projects: every character but a letter or digit becomes `-`. */
export const claudeProjectFolder = (workspace: string) => workspace.replace(/[^A-Za-z0-9]/g, '-')

export function claudeResumeCommand(sessionId: string, workspace: string, platform: NodeJS.Platform = process.platform): string {
  return inFolderCommand(workspace, [CLAUDE_BINARY, CLAUDE_FLAGS.resume, sessionId], platform)
}

type Line = Record<string, unknown>

const isRecord = (value: unknown): value is Line => typeof value === 'object' && value !== null && !Array.isArray(value)

function userText(line: Line): string | null {
  if (line.type !== 'user' || line.isMeta === true || !isRecord(line.message)) return null
  const { content } = line.message
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.flatMap((block) => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join(' ')
      : ''
  return text.trim() === '' || COMMAND_WRAPPER.test(text) ? null : text
}

function shortTitle(text: string): string {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== '') ?? ''
  const flat = firstLine.replace(/\s+/g, ' ').trim()
  return flat.length <= SESSION_TITLE_CHARS ? flat : `${flat.slice(0, SESSION_TITLE_CHARS - 1).trimEnd()}…`
}

/** Reads the head line by line up to the first user message; a line the byte cap cut short does not parse and is skipped. */
function readHead(head: string): { title: string; entryPoint: SessionEntryPoint } {
  const lines = head.split('\n')
  let entrypoint: string | undefined
  for (const raw of lines) {
    let line: unknown
    try {
      line = JSON.parse(raw)
    } catch {
      continue
    }
    if (!isRecord(line)) continue
    if (entrypoint === undefined && typeof line.entrypoint === 'string') entrypoint = line.entrypoint
    const text = userText(line)
    if (text !== null) return { title: shortTitle(text), entryPoint: ENTRY_POINTS[entrypoint ?? ''] ?? 'other' }
  }
  return { title: UNTITLED_SESSION, entryPoint: ENTRY_POINTS[entrypoint ?? ''] ?? 'other' }
}

export function listClaudeSessions(workspace: string, options: SessionListOptions = {}): HostSession[] {
  const files = options.files ?? nodeSessionFiles
  const limit = options.limit ?? DEFAULT_SESSION_LIMIT
  const folder = join(userHomeOf(options), CLAUDE_PROJECTS_DIR, claudeProjectFolder(files.realpath(workspace)))
  const found = files.list(folder).flatMap((name) => {
    const id = SESSION_FILE.exec(name)?.[1]
    if (!id) return []
    const path = join(folder, name)
    const mtimeMs = files.mtimeMs(path)
    return mtimeMs === null ? [] : [{ id, path, mtimeMs }]
  })
  return found
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, Math.max(0, limit))
    .map(({ id, path, mtimeMs }) => ({
      id, ...readHead(files.readHead(path, SESSION_HEAD_BYTES)), updatedAt: new Date(mtimeMs).toISOString(),
    }))
}
