import { expect, test } from 'bun:test'
import { binaryIdentity } from '../src/engine/common/binary'
import { ReleaseError } from '../src/engine/release/error'
import {
  binaryChannel, channelBinary, channelOf, compareVersions, parseVersion, tagOfVersion, versionOfTag,
} from '../src/engine/release/version'

test('parseVersion reads core, prerelease and ignores build metadata', () => {
  expect(parseVersion('v1.2.3-rc.1+abc')).toEqual({ core: [1, 2, 3], pre: ['rc', '1'] })
  expect(parseVersion(' 0.1.0 ')).toEqual({ core: [0, 1, 0], pre: [] })
  expect(parseVersion('1.2')).toBeUndefined()
})

test('compareVersions orders releases above prereleases and numeric identifiers numerically', () => {
  expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0)
  expect(compareVersions('1.0.0-rc.10', '1.0.0-rc.9')).toBeGreaterThan(0)
  expect(compareVersions('1.0.0-rc.1', '1.0.0-rc.1.1')).toBeLessThan(0)
  expect(compareVersions('2.0.0', '10.0.0')).toBeLessThan(0)
  expect(compareVersions('v1.2.3', '1.2.3')).toBe(0)
})

test('compareVersions refuses an unparsable version with a ReleaseError', () => {
  expect(() => compareVersions('nope', '1.0.0')).toThrow(ReleaseError)
  expect(() => compareVersions('nope', '1.0.0')).toThrow('cannot compare versions nope and 1.0.0')
})

test('channelOf reads the channel from the prerelease', () => {
  expect(channelOf('1.0.0')).toBe('stable')
  expect(channelOf('1.0.0-rc.2')).toBe('rc')
  expect(channelOf('1.0.0-dev.4.gh12')).toBe('dev')
})

test('a channel binary keeps its channel; the stable binary follows its version', () => {
  expect(binaryChannel(binaryIdentity('/bin/jobduck-rc', {}), '1.0.0')).toBe('rc')
  expect(binaryChannel(binaryIdentity('/bin/jobduck', {}), '1.0.0-dev.1')).toBe('dev')
  expect(channelBinary('stable')).toBe('jobduck')
  expect(channelBinary('dev')).toBe('jobduck-dev')
})

test('tags and versions convert both ways', () => {
  expect(versionOfTag('v1.2.3')).toBe('1.2.3')
  expect(tagOfVersion('1.2.3')).toBe('v1.2.3')
  expect(tagOfVersion('v1.2.3')).toBe('v1.2.3')
})
