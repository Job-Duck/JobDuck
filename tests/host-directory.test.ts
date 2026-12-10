import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { FALLBACK_HOST_ID, HOST_DIRECTORY, HOST_IDS, adapterById } from '../src/adapters/registry'
import { sandbox } from './helpers'

const ROOT = join(import.meta.dir, '..')

test('reading the host directory before it is provided fails with an error naming the call that provides it', () => {
  const read = "import { hostDirectory } from './src/engine/common/host-directory'; hostDirectory()"
  const box = sandbox()
  try {
    const result = Bun.spawnSync(['bun', '-e', read], {
      cwd: ROOT, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, HOME: box.userHome, USERPROFILE: box.userHome },
    })
    expect(result.exitCode).not.toBe(0)
    const stderr = result.stderr.toString()
    expect(stderr).toContain('the host directory was not provided')
    expect(stderr).toContain('provideHostDirectory(HOST_DIRECTORY)')
  } finally {
    box.cleanup()
  }
})

test('the registry directory lists the registry ids and its default host', () => {
  const box = sandbox()
  try {
    expect(HOST_DIRECTORY.ids).toEqual(HOST_IDS)
    expect(HOST_DIRECTORY.defaultHostId({ workspace: box.workspace, home: box.home, userHome: box.userHome })).toBe(FALLBACK_HOST_ID)
  } finally {
    box.cleanup()
  }
})

test('the registry directory builds the same headless argv as the adapter', () => {
  for (const id of HOST_IDS) {
    expect(HOST_DIRECTORY.headlessArgv(id, 'find jobs')).toEqual(adapterById(id).headless.command({ prompt: 'find jobs' }).argv)
  }
})
