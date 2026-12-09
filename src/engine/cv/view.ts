import { type Cv, type CvSummary, getCvDetail, listCvs } from '../db/cvs'
import type { Db } from '../db/client'
import { cvFileView } from './file'

export const cvSummary = (cv: Cv | CvSummary) => ({
  id: cv.id, kind: cv.kind, label: cv.label, posting_id: cv.posting_id, parent_id: cv.parent_id, file_path: cv.file_path,
  created_at: cv.created_at, ...('part_count' in cv ? { part_count: cv.part_count } : {}),
})

export const listCvSummaries = (db: Db) => listCvs(db).map(cvSummary)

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
