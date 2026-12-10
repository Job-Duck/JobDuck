import { type Posting, type PostingInput, postingFields, postingSources, updatePosting } from '../engine/db/postings'
import type { Db } from '../engine/db/client'
import { type FetchLike, FreehireJob, getJob } from '../engine/sources/freehire/client'
import { toPostingInput } from '../engine/sources/freehire/map'
import type { AgentProposal } from '../engine/posting/evidence'
import type { LookupLike } from '../engine/posting/fetch'
import { missingIdentity, type PostingFields } from '../engine/posting/fields'
import { type Resolution, resolvePosting } from '../engine/posting/resolve'

export const SEARCH_EXCERPT_CHARS = 1_100

export interface ResolutionDeps {
  fetch?: FetchLike
  lookup?: LookupLike
  sleep?: (ms: number) => Promise<void>
}

export interface AgentEvidence {
  html?: string
  text?: string
  fields?: AgentProposal[]
}

export interface ResolveRequest extends AgentEvidence {
  url: string | null
  posting?: Posting
  seed?: PostingFields
  detail: boolean
  /** Read the posting afresh, as if nothing were stored: a reapply picks up a description that changed at the same URL. */
  fresh?: boolean
}

export interface ResolvedPosting {
  resolution: Resolution
  input: Omit<PostingInput, 'source' | 'url' | 'title' | 'company'>
}

export function storedFreehire(posting: Posting | undefined): FreehireJob | undefined {
  if (!posting?.raw) return undefined
  try {
    const parsed = FreehireJob.safeParse(JSON.parse(posting.raw))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

function publicSlug(job: FreehireJob | undefined): string | undefined {
  const slug = (job as Record<string, unknown> | undefined)?.public_slug
  return typeof slug === 'string' && slug.trim() !== '' ? slug : undefined
}

async function fetchDetail(job: FreehireJob | undefined, deps: ResolutionDeps): Promise<FreehireJob | undefined> {
  const slug = publicSlug(job)
  if (!slug) return undefined
  try {
    return (await getJob(slug, { fetch: deps.fetch, sleep: deps.sleep })) ?? undefined
  } catch {
    return undefined
  }
}

export async function resolveForPosting(request: ResolveRequest, deps: ResolutionDeps): Promise<ResolvedPosting> {
  const stored = storedFreehire(request.posting)
  const detail = request.detail ? await fetchDetail(stored, deps) : undefined
  const posting = request.fresh ? undefined : request.posting
  const known = {
    fields: { ...request.seed, ...(posting ? postingFields(posting) : {}) },
    sources: posting ? postingSources(posting) : {},
  }
  const resolution = await resolvePosting({
    url: request.url, freehire: request.fresh ? detail : (detail ?? stored), known, html: request.html, text: request.text,
    agent: request.fields,
  }, { fetch: deps.fetch, lookup: deps.lookup })
  return {
    resolution,
    input: {
      ...resolution.fields,
      sources: resolution.sources,
      pay_stated: resolution.pay_stated,
      resolved_at: new Date().toISOString(),
      raw: detail ? JSON.stringify({ ...stored, ...detail }) : undefined,
    },
  }
}

/** The resolution as the agent sees it: a title or company the posting still lacks is missing too, for the agent to fill. */
export function resolutionView(resolution: Resolution, posting: Posting): Record<string, unknown> {
  const { next, quality, pay_stated: payStated, fetched, rejected } = resolution
  const unnamed = missingIdentity(postingFields(posting))
  const missing = [...unnamed, ...resolution.missing]
  const step = next === 'done' && quality !== 'gone' && unnamed.length > 0 ? 'agent_fill' : next
  return { missing, next: step, quality, pay_stated: payStated, sources: postingSources(posting), fetched, rejected }
}

const holdsSearchExcerpt = (posting: Posting) =>
  posting.resolved_at === null && (posting.description?.length ?? 0) <= SEARCH_EXCERPT_CHARS

export async function withFullDescription(db: Db, posting: Posting, deps: ResolutionDeps): Promise<Posting> {
  const stored = storedFreehire(posting)
  if (!publicSlug(stored) || !holdsSearchExcerpt(posting)) return posting
  const detail = await fetchDetail(stored, deps)
  if (!detail) return posting
  return updatePosting(db, posting.id, {
    ...toPostingInput(detail), raw: JSON.stringify({ ...stored, ...detail }), resolved_at: new Date().toISOString(),
  })
}
