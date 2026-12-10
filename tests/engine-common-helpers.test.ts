import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { type Sandbox, sandbox } from './helpers'
import { errorMessage } from '../src/engine/common/errors'
import { isInside, readIfExists, revisionOf, sha256Hex } from '../src/engine/common/files'
import { isPlainObject } from '../src/engine/common/guards'
import { parseJsonOr } from '../src/engine/common/json'
import { nowIso } from '../src/engine/common/time'
import { formatIssues, parseOrExplain } from '../src/engine/common/zod'
import { nowIso as clientNowIso } from '../src/engine/db/client'

let box: Sandbox

beforeEach(() => {
  box = sandbox()
})

afterEach(() => {
  box.cleanup()
})

describe('isPlainObject', () => {
  test('accepts objects and refuses null, arrays and primitives', () => {
    expect(isPlainObject({ a: 1 })).toBe(true)
    expect(isPlainObject({})).toBe(true)
    expect(isPlainObject(null)).toBe(false)
    expect(isPlainObject([])).toBe(false)
    expect(isPlainObject('text')).toBe(false)
    expect(isPlainObject(undefined)).toBe(false)
  })
})

describe('errorMessage', () => {
  test('uses an Error message and stringifies anything else', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom')
    expect(errorMessage('plain')).toBe('plain')
    expect(errorMessage(42)).toBe('42')
    expect(errorMessage(undefined)).toBe('undefined')
  })
})

describe('sha256Hex', () => {
  test('hashes text and bytes alike', () => {
    const expected = 'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9'
    expect(sha256Hex('hello world')).toBe(expected)
    expect(sha256Hex(new TextEncoder().encode('hello world'))).toBe(expected)
  })

  test('revisionOf is its first 16 characters', () => {
    expect(revisionOf('hello world')).toBe(sha256Hex('hello world').slice(0, 16))
  })
})

describe('parseJsonOr', () => {
  test('parses valid JSON', () => {
    expect(parseJsonOr('{"a":[1,2]}', {})).toEqual({ a: [1, 2] })
    expect(parseJsonOr('null', 'fallback')).toBeNull()
  })

  test('returns the fallback for null text and for bad JSON', () => {
    expect(parseJsonOr(null, [])).toEqual([])
    expect(parseJsonOr('{not json', 'fallback')).toBe('fallback')
    expect(parseJsonOr('', undefined)).toBeUndefined()
  })
})

describe('isInside', () => {
  const root = join('/work', 'space')

  test('a path under the root is inside', () => {
    expect(isInside(root, join(root, 'a', 'b.txt'))).toBe(true)
    expect(isInside(root, join(root, '..x'))).toBe(true)
  })

  test('the root itself is inside unless includeRoot is false', () => {
    expect(isInside(root, root)).toBe(true)
    expect(isInside(root, root, { includeRoot: false })).toBe(false)
  })

  test('a sibling sharing the root prefix is outside', () => {
    expect(isInside(root, `${root}-other`)).toBe(false)
    expect(isInside(root, join('/work', 'spaceship', 'file'))).toBe(false)
  })

  test('a parent or a path through .. is outside', () => {
    expect(isInside(root, '/work')).toBe(false)
    expect(isInside(root, join(root, '..', 'elsewhere'))).toBe(false)
  })
})

describe('readIfExists', () => {
  test('reads an existing file', () => {
    const path = join(box.workspace, 'note.txt')
    writeFileSync(path, 'hello')
    expect(readIfExists(path)).toBe('hello')
  })

  test('returns undefined for a missing file', () => {
    expect(readIfExists(join(box.workspace, 'missing.txt'))).toBeUndefined()
  })

  test('rethrows an error other than ENOENT', () => {
    expect(() => readIfExists(box.workspace)).toThrow(expect.objectContaining({ code: 'EISDIR' }))
  })
})

describe('zod issue formatting', () => {
  const Schema = z.object({ name: z.string(), age: z.number() }).strict()

  test('formatIssues joins every issue with its path', () => {
    const parsed = Schema.safeParse({ name: 1, age: 'old' })
    expect(parsed.success).toBe(false)
    expect(formatIssues(parsed.error!)).toBe(
      'name: Invalid input: expected string, received number; age: Invalid input: expected number, received string')
  })

  test('formatIssues leaves out an empty path', () => {
    const parsed = z.string().min(2, 'too short').safeParse('a')
    expect(formatIssues(parsed.error!)).toBe('too short')
  })

  test('parseOrExplain returns the data or explains the first issue', () => {
    expect(parseOrExplain(Schema, { name: 'a', age: 1 }, 'profile')).toEqual({ name: 'a', age: 1 })
    expect(() => parseOrExplain(Schema, { name: 'a', age: 1, extra: true }, 'profile'))
      .toThrow('profile value: Unrecognized key: "extra": extra')
    expect(() => parseOrExplain(z.string(), 3, 'field')).toThrow('field value: Invalid input: expected string, received number')
  })
})

describe('nowIso', () => {
  test('is an ISO timestamp and the db client re-exports it', () => {
    expect(nowIso()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(clientNowIso).toBe(nowIso)
  })
})
