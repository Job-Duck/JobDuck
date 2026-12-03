import { POSTINGS } from '../data/postings'
import type { FlowSpec, Posting, SiteConfig, SiteKind } from '../engine/types'
import * as registry from './registry'

export { POSTINGS }

export const SITES: SiteConfig[] = Object.values(registry)

const byId = <T extends { id: string }>(items: T[]): Readonly<Record<string, T>> =>
  Object.fromEntries(items.map((item) => [item.id, item]))

export const postingsById: Readonly<Record<string, Posting>> = byId(POSTINGS)

export const siteById: Readonly<Record<string, SiteConfig>> = byId(SITES)

export const siteKinds: Readonly<Record<string, SiteKind>> =
  Object.fromEntries(SITES.map((site) => [site.id, site.kind]))

export function flowForPosting(site: SiteConfig, posting: Posting): FlowSpec | undefined {
  const { apply } = posting
  if (apply.mode === 'external') return apply.siteId === site.id ? site.flows[0] : undefined
  if (apply.mode === 'unavailable') return undefined
  return site.flows.find((flow) => flow.id === apply.flowId)
}
