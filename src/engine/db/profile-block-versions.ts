import { createHash } from 'node:crypto'
import type { Profile } from '../profile/profile'
import {
  type BlockContent, type BlockContents, blockContents, isEmptyBlock, PROFILE_BLOCKS, type ProfileBlock,
} from '../profile/profile-blocks'
import { type Db, nowIso, one, transaction } from './client'

export interface BlockVersion<B extends ProfileBlock = ProfileBlock> {
  block: B
  version: number
  content: BlockContents[B]
  sha256: string
  created_at: string
}

interface BlockVersionRow {
  block: ProfileBlock
  version: number
  content: string
  sha256: string
  created_at: string
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]))
  }
  return value
}

const canonicalJson = (content: BlockContent) => JSON.stringify(canonical(content))
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

const toVersion = (row: BlockVersionRow): BlockVersion => ({ ...row, content: JSON.parse(row.content) } as BlockVersion)

export function latestBlockVersion<B extends ProfileBlock>(db: Db, block: B): BlockVersion<B> | undefined {
  const row = one<BlockVersionRow>(db.prepare(`SELECT block, version, content, sha256, created_at FROM profile_block_versions
      WHERE block = ? ORDER BY version DESC LIMIT 1`), block)
  return row ? toVersion(row) as BlockVersion<B> : undefined
}

export function getBlockVersion(db: Db, block: ProfileBlock, version: number): BlockVersion | undefined {
  const row = one<BlockVersionRow>(db.prepare(`SELECT block, version, content, sha256, created_at FROM profile_block_versions
      WHERE block = ? AND version = ?`), block, version)
  return row ? toVersion(row) : undefined
}

export function listBlockVersions(db: Db, block?: ProfileBlock): BlockVersion[] {
  return (db.prepare(`SELECT block, version, content, sha256, created_at FROM profile_block_versions
      WHERE ? IS NULL OR block = ? ORDER BY block, version`).all(block ?? null, block ?? null) as BlockVersionRow[])
    .map(toVersion)
}

/**
 * Appends a version of each block whose content differs from its latest version, compared by sha256. A block that
 * has never been saved gets no version while it is empty.
 */
export function recordBlockVersions(db: Db, profile: Profile): BlockVersion[] {
  const contents = blockContents(profile)
  return transaction(db, () => {
    const appended: BlockVersion[] = []
    for (const block of PROFILE_BLOCKS) {
      const content = contents[block]
      const json = canonicalJson(content)
      const hash = sha256(json)
      const latest = latestBlockVersion(db, block)
      if (latest ? latest.sha256 === hash : isEmptyBlock(content)) continue
      const row = one<BlockVersionRow>(db.prepare(`INSERT INTO profile_block_versions (block, version, content, sha256, created_at)
          VALUES (?, ?, ?, ?, ?)
          RETURNING block, version, content, sha256, created_at`), block, (latest?.version ?? 0) + 1, json, hash, nowIso())
      if (!row) throw new Error(`saving a version of the ${block} block returned no row`)
      appended.push(toVersion(row))
    }
    return appended
  })
}
