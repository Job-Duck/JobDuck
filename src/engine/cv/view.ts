import { CURRENT_PROFILE_LABEL, type Cv, type CvSummary, currentProfileDetail, getCvDetail, listCvs } from '../db/cvs'
import { type Db, nowIso } from '../db/client'
import { type UploadedResume, uploadedResumes } from '../onboarding/ledger'
import { cvFileView } from './file'

export const CURRENT_CV_ID = 'current'
export const UPLOADED_CV_PREFIX = 'uploaded/'

export const cvSummary = (cv: Cv | CvSummary) => ({
  id: cv.id, kind: cv.kind, label: cv.label, posting_id: cv.posting_id, parent_id: cv.parent_id, file_path: cv.file_path,
  created_at: cv.created_at, edited_by: cv.edited_by, ...('part_count' in cv ? { part_count: cv.part_count } : {}),
})

/** The saved CVs, as list_cvs returns them. */
export const listCvSummaries = (db: Db) => listCvs(db).map(cvSummary)

const currentSummary = (partCount: number) => ({
  id: CURRENT_CV_ID, kind: 'current' as const, label: CURRENT_PROFILE_LABEL, posting_id: null, parent_id: null, file_path: null,
  created_at: nowIso(), edited_by: null, part_count: partCount,
})

const uploadedSummary = (resume: UploadedResume) => ({
  id: `${UPLOADED_CV_PREFIX}${resume.sha256}`, kind: 'uploaded' as const, label: resume.name, posting_id: null, parent_id: null,
  file_path: resume.path, sha256: resume.sha256, created_at: resume.imported_at, edited_by: null,
})

/** The live Current profile CV: never saved, built from the latest blocks and accepted facts each time it is read. */
export function currentCvView(db: Db) {
  const { parts, resume } = currentProfileDetail(db)
  return { cv: currentSummary(parts.length), parts, resume, file: null }
}

/** The resumes the user uploaded to inbox/ and imported; none when the import ledger cannot be read. */
export function listUploadedResumes(home: string, workspace: string, log: (message: string) => void): UploadedResume[] {
  try {
    return uploadedResumes(home, workspace)
  } catch (error) {
    log(`uploaded CVs unavailable: ${error instanceof Error ? error.message : String(error)}`)
    return []
  }
}

/** The dashboard's CV list: the live Current profile when it has parts, the uploaded resumes, then every saved CV. */
export function cvList(db: Db, home: string, workspace: string, log: (message: string) => void) {
  const current = currentCvView(db).cv
  return [
    ...(current.part_count > 0 ? [current] : []),
    ...listUploadedResumes(home, workspace, log).map(uploadedSummary),
    ...listCvSummaries(db),
  ]
}

/** One CV exactly as saved, as get_cv and the dashboard return it; undefined for an unknown id. */
export function cvView(db: Db, workspace: string, id: number) {
  const detail = getCvDetail(db, id)
  if (!detail) return undefined
  const { cv } = detail
  const file = cv.file_path === null || cv.file_sha256 === null
    ? null
    : cvFileView(workspace, { path: cv.file_path, sha256: cv.file_sha256 })
  return { cv: cvSummary(cv), parts: detail.parts, resume: detail.resume, file }
}

export type CvView = NonNullable<ReturnType<typeof cvView>>
