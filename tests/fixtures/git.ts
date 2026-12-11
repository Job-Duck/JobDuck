import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export interface TempRepoOptions {
  prefix: string
  branch?: string
  env?: Record<string, string>
}

export interface TempRepo {
  dir: string
  env: Record<string, string | undefined>
  git(...args: string[]): string
  commit(files: Record<string, string>, message: string): void
  cleanup(): void
}

const IDENTITY = { name: 'Test', email: 'test@example.com' }

export function tempRepo({ prefix, branch = 'dev', env = {} }: TempRepoOptions): TempRepo {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  const repoEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: IDENTITY.name,
    GIT_AUTHOR_EMAIL: IDENTITY.email,
    GIT_COMMITTER_NAME: IDENTITY.name,
    GIT_COMMITTER_EMAIL: IDENTITY.email,
    ...env,
  }
  const git = (...args: string[]): string => {
    const result = Bun.spawnSync(['git', ...args], { cwd: dir, env: repoEnv })
    if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`)
    return result.stdout.toString().trim()
  }
  const commit = (files: Record<string, string>, message: string): void => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
    git('add', '-A')
    git('commit', '-q', '-m', message)
  }
  git('init', '-q', '-b', branch)
  git('config', 'user.name', IDENTITY.name)
  git('config', 'user.email', IDENTITY.email)
  git('config', 'commit.gpgsign', 'false')
  git('config', 'tag.gpgsign', 'false')
  return { dir, env: repoEnv, git, commit, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}
