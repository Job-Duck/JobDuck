// Build this checkout and install it as jobduck-local, beside the jobduck on PATH (else ~/.local/bin).
// Usage: bun run install:local
import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { onPath, pathHint } from './install'

const EXECUTABLE_FILE_MODE = 0o755
const LOCAL_BINARY = 'jobduck-local'
const ENTRY = join('src', 'cli', 'index.ts')

export type Build = (root: string, entry: string, outfile: string) => void

export interface InstallLocalOptions {
  root?: string
  platform?: NodeJS.Platform
  pathEnv?: string
  userHome?: string
  build?: Build
  out?: (line: string) => void
}

const executable = (name: string, platform: NodeJS.Platform) => (platform === 'win32' ? `${name}.exe` : name)

const pathSeparator = (platform: NodeJS.Platform) =>
  platform === process.platform ? delimiter : platform === 'win32' ? ';' : ':'

/** The folder holding the jobduck found first on PATH, if any. */
export function stableBinaryDir(pathEnv: string, platform: NodeJS.Platform): string | undefined {
  const name = executable('jobduck', platform)
  return pathEnv.split(pathSeparator(platform)).filter(Boolean).find((dir) => existsSync(join(dir, name)))
}

export function installDir(pathEnv: string, platform: NodeJS.Platform, userHome: string): string {
  return resolve(stableBinaryDir(pathEnv, platform) ?? join(userHome, '.local', 'bin'))
}

const compile: Build = (root, entry, outfile) => {
  const build = Bun.spawnSync([process.execPath, 'build', '--compile', entry, '--outfile', outfile], {
    cwd: root, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit',
  })
  if (build.exitCode !== 0) throw new Error(`bun build --compile exited ${build.exitCode}`)
}

function place(staged: string, dest: string, platform: NodeJS.Platform): void {
  if (platform === 'win32' && existsSync(dest)) {
    const old = `${dest}.old`
    rmSync(old, { force: true })
    renameSync(dest, old)
  }
  renameSync(staged, dest)
  if (platform !== 'win32') chmodSync(dest, EXECUTABLE_FILE_MODE)
}

export function installLocal(options: InstallLocalOptions = {}): string {
  const platform = options.platform ?? process.platform
  const pathEnv = options.pathEnv ?? process.env.PATH ?? process.env.Path ?? ''
  const out = options.out ?? ((line: string) => console.log(line))
  const root = resolve(options.root ?? join(import.meta.dir, '..'))
  const dir = installDir(pathEnv, platform, options.userHome ?? homedir())
  const name = executable(LOCAL_BINARY, platform)
  const dest = join(dir, name)
  const build = options.build ?? compile

  mkdirSync(dir, { recursive: true })
  const staging = mkdtempSync(join(dir, `.${LOCAL_BINARY}-`))
  try {
    const staged = join(staging, name)
    build(root, ENTRY, staged)
    if (!existsSync(staged)) throw new Error(`the build wrote no ${staged}`)
    place(staged, dest, platform)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }

  out(`Installed this checkout as ${LOCAL_BINARY} at ${dest}`)
  if (!onPath(dir, pathEnv, platform)) for (const line of pathHint(dir, platform)) out(line)
  return dest
}

if (import.meta.main) {
  try {
    installLocal()
  } catch (error) {
    console.error(`install:local: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
