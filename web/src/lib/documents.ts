import type { ApplicationDocument, ApplicationRow } from './types'

export const jobDescriptionOf = (row: Pick<ApplicationRow, 'documents'>): ApplicationDocument | null =>
  row.documents.find((document) => document.kind === 'job_description') ?? null

export const jobDescriptionPath = (applicationId: number) => `/api/applications/${applicationId}/documents/job_description`

export const revealJobDescriptionPath = (applicationId: number) => `${jobDescriptionPath(applicationId)}/reveal`
