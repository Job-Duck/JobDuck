import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import { getApplicationWithPosting } from '../db/applications'
import {
  type ApplicationDocument, type DocumentKind, listApplicationDocuments, saveApplicationDocument,
} from '../db/application-documents'
import type { Db } from '../db/client'
import { BYTES_PER_MIB } from '../common/bytes'
import { writePrivateFile } from '../common/files'
import { sha256Of } from '../onboarding/ledger'

export const APPLICATIONS_DIR = 'applications'
export const JOB_DESCRIPTION_FILE = 'job-description.pdf'
export const JOB_DESCRIPTION_MAX_MIB = 5
export const JOB_DESCRIPTION_MAX_BYTES = JOB_DESCRIPTION_MAX_MIB * BYTES_PER_MIB
export const COMPANY_SLUG_MAX_LENGTH = 40
export const FALLBACK_SLUG = 'application'
const PDF_MAGIC = new TextEncoder().encode('%PDF-')

export class DocumentRejectedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DocumentRejectedError'
  }
}

export class DocumentPathError extends Error {
  constructor(readonly path: string) {
    super(`${path} is outside the workspace's ${APPLICATIONS_DIR}/ folder; Job Duck only opens files there`)
    this.name = 'DocumentPathError'
  }
}

export interface ApplicationDocumentView {
  kind: DocumentKind
  path: string
  absolute_path: string | null
  exists: boolean
  /** The name the file had when the user picked it, null when unknown. */
  original_name: string | null
}

export function companySlug(company: string): string {
  const ascii = company.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  if (!/[a-z]/.test(ascii)) return FALLBACK_SLUG
  return ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, COMPANY_SLUG_MAX_LENGTH).replace(/-+$/, '')
}

/** The folder an application's documents live in, named once from the company it had then; `application-<id>` when it had none. */
export const applicationFolder = (company: string, applicationId: number) =>
  `${APPLICATIONS_DIR}/${companySlug(company)}-${applicationId}`

const isInside = (root: string, path: string) => {
  const rel = relative(root, path)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** The absolute path of a stored workspace-relative document path, refused unless it stays inside applications/. */
export function resolveDocumentPath(workspace: string, storedPath: string): string {
  if (isAbsolute(storedPath)) throw new DocumentPathError(storedPath)
  const root = resolve(workspace, APPLICATIONS_DIR)
  const absolute = resolve(workspace, ...storedPath.split('/'))
  if (!isInside(root, absolute)) throw new DocumentPathError(storedPath)
  if (existsSync(absolute) && !isInside(realpathSync(root), realpathSync(absolute))) throw new DocumentPathError(storedPath)
  return absolute
}

function documentView(workspace: string, document: ApplicationDocument): ApplicationDocumentView {
  try {
    const absolute = resolveDocumentPath(workspace, document.path)
    return { kind: document.kind, path: document.path, absolute_path: absolute, exists: existsSync(absolute), original_name: document.original_name }
  } catch (error) {
    if (error instanceof DocumentPathError) {
      return { kind: document.kind, path: document.path, absolute_path: null, exists: false, original_name: document.original_name }
    }
    throw error
  }
}

export function applicationDocuments(db: Db, workspace: string, applicationId: number): ApplicationDocumentView[] {
  return listApplicationDocuments(db, applicationId).map((document) => documentView(workspace, document))
}

function checkPdf(bytes: Uint8Array): void {
  if (bytes.byteLength > JOB_DESCRIPTION_MAX_BYTES) {
    throw new DocumentRejectedError(`the job description is ${bytes.byteLength} bytes; the limit is ${JOB_DESCRIPTION_MAX_BYTES} (${JOB_DESCRIPTION_MAX_MIB} MiB)`)
  }
  if (bytes.byteLength < PDF_MAGIC.byteLength || PDF_MAGIC.some((byte, index) => bytes[index] !== byte)) {
    throw new DocumentRejectedError('the job description must be a PDF (its first bytes must be %PDF-)')
  }
}

function folderFor(db: Db, workspace: string, applicationId: number, company: string): string {
  const existing = listApplicationDocuments(db, applicationId)[0]
  if (existing) {
    resolveDocumentPath(workspace, existing.path)
    return existing.path.split('/').slice(0, -1).join('/')
  }
  return applicationFolder(company, applicationId)
}

export function attachJobDescription(
  db: Db, workspace: string, applicationId: number, bytes: Uint8Array, originalName?: string,
): ApplicationDocumentView {
  checkPdf(bytes)
  const application = getApplicationWithPosting(db, applicationId)
  if (!application) throw new Error(`application ${applicationId} not found`)
  const path = `${folderFor(db, workspace, applicationId, application.company)}/${JOB_DESCRIPTION_FILE}`
  const absolute = resolveDocumentPath(workspace, path)
  mkdirSync(dirname(absolute), { recursive: true })
  writePrivateFile(absolute, bytes)
  const name = originalName === undefined ? '' : basename(originalName.replace(/\\/g, '/')).trim()
  const saved = saveApplicationDocument(db, {
    applicationId, kind: 'job_description', path, sha256: sha256Of(bytes), ...(name === '' ? {} : { originalName: name }),
  })
  return documentView(workspace, saved)
}
