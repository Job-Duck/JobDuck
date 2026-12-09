import { jobDescriptionOf } from './documents'
import { safeUrl } from './format'
import type { ApplicationRow, PostingRow } from './types'

export const AGENT_WILL_READ = 'Agent Will Read'
export const UNKNOWN_COMPANY = 'Unknown Company'
export const UNTITLED_ROLE = 'Untitled Role'

export interface NameParts {
  company: string | null
  title: string | null
  url: string | null
  documentName: string | null
  resolvedAt: string | null
}

export interface DisplayName {
  company: string
  title: string
  /** The posting still lacks a company or title, and the agent has not read it yet. */
  unread: boolean
}

const filled = (value: string | null) => value?.trim() || null

const fileName = (path: string) => path.split(/[\\/]/).pop() || path

export function urlHost(url: string | null): string | null {
  if (!safeUrl(url)) return null
  return new URL(url).hostname || null
}

/**
 * The company and title to show, never blank: a posting the user added with no company or title shows where it
 * came from, the URL's host or the PDF's file name, until the agent reads it.
 */
export function displayName(parts: NameParts): DisplayName {
  const company = filled(parts.company)
  const title = filled(parts.title)
  const origin = urlHost(parts.url) ?? filled(parts.documentName)
  return {
    company: company ?? origin ?? UNKNOWN_COMPANY,
    title: title ?? (company === null ? UNTITLED_ROLE : origin ?? UNTITLED_ROLE),
    unread: parts.resolvedAt === null && (company === null || title === null),
  }
}

export function applicationName(
  row: Pick<ApplicationRow, 'company' | 'title' | 'url' | 'documents' | 'posting_resolved_at'>,
): DisplayName {
  const document = jobDescriptionOf(row)
  return displayName({
    company: row.company,
    title: row.title,
    url: row.url,
    documentName: document ? document.original_name ?? fileName(document.path) : null,
    resolvedAt: row.posting_resolved_at,
  })
}

export const nameLine = (name: DisplayName) => `${name.company} — ${name.title}`

/** A name that carries no posting link, such as a follow-up due or a matched email. */
export const bareName = (company: string | null, title: string | null): DisplayName =>
  displayName({ company, title, url: null, documentName: null, resolvedAt: null })

export function postingName(
  row: Pick<PostingRow, 'company' | 'title' | 'url' | 'job_description_name' | 'resolved_at'>,
): DisplayName {
  return displayName({
    company: row.company,
    title: row.title,
    url: row.url,
    documentName: row.job_description_name === null ? null : fileName(row.job_description_name),
    resolvedAt: row.resolved_at,
  })
}
