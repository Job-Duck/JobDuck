import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const versionFile = join(import.meta.dir, '..', '.bun-version')
const version = readFileSync(versionFile, 'utf8').trim()
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`${versionFile} must hold one Bun version such as 1.3.4, got '${version}'`)
  process.exit(1)
}

const run = Bun.spawnSync([process.execPath, 'x', `bun@${version}`, 'test', ...process.argv.slice(2)], {
  cwd: join(import.meta.dir, '..'),
  stdio: ['inherit', 'inherit', 'inherit'],
})
process.exit(run.exitCode ?? 1)
