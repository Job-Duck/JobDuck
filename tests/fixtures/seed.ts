import type { Db } from '../../src/engine/db/client'
import { type Application, type CreateApplicationInput, createApplication } from '../../src/engine/db/applications'
import { type Posting, type PostingInput, upsertPosting } from '../../src/engine/db/postings'

const MINUTE_MS = 60_000

export const seedPosting = (db: Db, input: Partial<PostingInput> = {}): Posting =>
  upsertPosting(db, { source: 'manual', url: 'https://jobs.example.com/1', title: 'Engineer', company: 'Acme', ...input })

export const seedApplication = (
  db: Db, posting: Partial<PostingInput> = {}, application: Omit<CreateApplicationInput, 'postingId'> = {},
): Application => createApplication(db, { postingId: seedPosting(db, posting).id, ...application })

/** Postings one minute apart from 2026-01-01; every even-indexed one gets an applied application. */
export function seedPostings(db: Db, count: number): void {
  const base = Date.parse('2026-01-01T00:00:00.000Z')
  for (let i = 0; i < count; i++) {
    const { id } = seedPosting(db, {
      url: `https://jobs.example.com/${i}`, title: `Engineer ${i}`, posted_at: new Date(base + i * MINUTE_MS).toISOString(),
    })
    if (i % 2 === 0) createApplication(db, { postingId: id, status: 'applied' })
  }
}
