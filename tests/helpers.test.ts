import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { preserveEnv, sandbox } from './helpers'

let restoreEnv: () => void
const jobduckHome = (): string | undefined => process.env.JOBDUCK_HOME
beforeEach(() => { restoreEnv = preserveEnv('JOBDUCK_HOME', 'JOBDUCK_TEST_PROBE') })
afterEach(() => restoreEnv())

test('sandbox cleanup restores a JOBDUCK_HOME that was set before it', () => {
  process.env.JOBDUCK_HOME = '/example/previous-home'
  const box = sandbox()
  expect(jobduckHome()).toBe(box.home)
  box.cleanup()
  expect(jobduckHome()).toBe('/example/previous-home')
  expect(existsSync(box.root)).toBe(false)
})

test('sandbox cleanup leaves JOBDUCK_HOME unset when it was unset before', () => {
  delete process.env.JOBDUCK_HOME
  const box = sandbox()
  expect(jobduckHome()).toBe(box.home)
  box.cleanup()
  expect('JOBDUCK_HOME' in process.env).toBe(false)
})

test('a second sandbox cleanup changes nothing', () => {
  delete process.env.JOBDUCK_HOME
  const box = sandbox()
  box.cleanup()
  process.env.JOBDUCK_HOME = '/example/later-home'
  box.cleanup()
  expect(jobduckHome()).toBe('/example/later-home')
})

test('preserveEnv restores each named variable to its value or to unset', () => {
  process.env.JOBDUCK_HOME = '/example/home'
  delete process.env.JOBDUCK_TEST_PROBE
  const restore = preserveEnv('JOBDUCK_HOME', 'JOBDUCK_TEST_PROBE')
  process.env.JOBDUCK_HOME = '/example/changed'
  process.env.JOBDUCK_TEST_PROBE = 'set'
  restore()
  expect(jobduckHome()).toBe('/example/home')
  expect('JOBDUCK_TEST_PROBE' in process.env).toBe(false)
})
