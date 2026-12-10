import {
  type ApplicationWithPosting, checkPostingApplication, createApplication, getApplicationWithPosting, reapplyFrozenMessage,
  reopenApplication,
} from '../db/applications'
import { type Db, transaction } from '../db/client'
import { checkEventDate } from '../db/dates'
import { findPostingByUrl, upsertPosting } from '../db/postings'
import { DEFAULT_REAPPLY_AFTER_DAYS } from '../permissions/permissions'
import { applicationDocuments } from './documents'

export const MANUAL_STATUSES = ['saved', 'applied'] as const
export type ManualStatus = (typeof MANUAL_STATUSES)[number]

export interface ManualApplicationInput {
  company?: string
  title?: string
  url?: string
  status: ManualStatus
  appliedAt?: string
  note?: string
}

export interface ManualApplicationOptions {
  /** `[apply] reapply_after_days`. */
  reapplyAfterDays?: number
  now?: Date
}

export class DuplicateApplicationError extends Error {
  constructor(readonly url: string, readonly applicationId: number, message = `${url} already has a live application, #${applicationId}`) {
    super(message)
    this.name = 'DuplicateApplicationError'
  }
}

function checkUrl(url: string | undefined): string | null {
  const trimmed = url?.trim() ?? ''
  if (trimmed === '') return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`url must be an http or https address, got ${JSON.stringify(trimmed)}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`url must be an http or https address, got ${JSON.stringify(trimmed)}`)
  }
  return trimmed
}

export interface ManualApplication {
  application: ApplicationWithPosting
  /** The posting's closed application was reopened after its reapply window instead of a new one being created. */
  reopened: boolean
}

/**
 * Saves what the user typed as a posting with source manual, left unresolved for the agent to read later, and its
 * application, or reopens the posting's closed one once its reapply window has passed. Nothing is fetched or parsed
 * here; a company or title left out stays empty until resolve_posting fills it.
 */
export function createManualApplication(db: Db, input: ManualApplicationInput, options: ManualApplicationOptions = {}): ManualApplication {
  const company = input.company?.trim() ?? ''
  const title = input.title?.trim() ?? ''
  const url = checkUrl(input.url)
  if (!(MANUAL_STATUSES as readonly string[]).includes(input.status)) {
    throw new Error(`status must be one of ${MANUAL_STATUSES.join(', ')}, got ${JSON.stringify(input.status)}`)
  }
  const appliedAt = input.status === 'applied' && input.appliedAt !== undefined ? checkEventDate(input.appliedAt, 'applied_at') : undefined
  const note = input.note?.trim() || undefined
  const reapplyAfterDays = options.reapplyAfterDays ?? DEFAULT_REAPPLY_AFTER_DAYS
  return transaction(db, () => {
    const known = url === null ? undefined : findPostingByUrl(db, url)
    const check = known ? checkPostingApplication(db, known.id, reapplyAfterDays, options.now) : { kind: 'new' as const }
    if (url !== null && check.kind === 'blocked') {
      const reopensOn = check.reapply.reapply_after
      throw new DuplicateApplicationError(url, check.existing.id,
        reopensOn ? `${url}: ${reapplyFrozenMessage(check.existing, reopensOn)}` : undefined)
    }
    const posting = upsertPosting(db, { source: 'manual', url, title, company })
    const reopened = check.kind === 'reopen'
    const application = reopened
      ? reopenApplication(db, check.closed.id, {
        status: input.status, source: 'dashboard', appliedAt, note, reapplyAfterDays, now: options.now,
      })
      : createApplication(db, { postingId: posting.id, status: input.status, source: 'dashboard', appliedAt, note, singleEvent: true })
    const row = getApplicationWithPosting(db, application.id)
    if (!row) throw new Error(`application ${application.id} not found`)
    return { application: row, reopened }
  })
}

export interface PostingToRead {
  application_id: number
  company: string
  title: string
  url: string | null
  job_description_path: string | null
}

/** Live applications on a manual posting no agent has read yet or whose company or title is still empty, oldest first. */
export function postingsToRead(db: Db, workspace: string): PostingToRead[] {
  const rows = db.prepare(`SELECT a.id, COALESCE(a.company_override, p.company) AS company,
      COALESCE(a.title_override, p.title) AS title, p.url
    FROM applications a JOIN postings p ON p.id = a.posting_id
    WHERE a.deleted_at IS NULL AND p.source = 'manual'
      AND (p.resolved_at IS NULL
        OR TRIM(COALESCE(a.company_override, p.company)) = ''
        OR TRIM(COALESCE(a.title_override, p.title)) = '')
    ORDER BY a.id`).all() as { id: number; company: string; title: string; url: string | null }[]
  return rows.map((row) => ({
    application_id: row.id,
    company: row.company,
    title: row.title,
    url: row.url,
    job_description_path: applicationDocuments(db, workspace, row.id)
      .find((document) => document.kind === 'job_description')?.absolute_path ?? null,
  }))
}
