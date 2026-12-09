import { ApiError } from './api'
import { BYTES_PER_MIB } from './constants'
import { safeUrl } from './format'
import { isEntryDate } from './status-entries'

export const MANUAL_STATUSES = ['saved', 'applied'] as const
export type ManualStatus = (typeof MANUAL_STATUSES)[number]
export const MANUAL_STATUS_LABELS: Record<ManualStatus, string> = { saved: 'Saved', applied: 'Applied' }

export const JOB_DESCRIPTION_MAX_MIB = 5
export const JOB_DESCRIPTION_MAX_BYTES = JOB_DESCRIPTION_MAX_MIB * BYTES_PER_MIB
export const JOB_DESCRIPTION_ACCEPT = '.pdf,application/pdf'
export const JOB_SOURCES = ['url', 'pdf'] as const
export type JobSource = (typeof JOB_SOURCES)[number]
export const JOB_SOURCE_LABELS: Record<JobSource, string> = { url: 'Job URL', pdf: 'Job Description PDF' }
export const AGENT_READS_HINT = 'Your agent reads the posting at its next session and fills in the company, title and details.'
export const ADDED_MESSAGE = 'Added. Your agent reads it at its next session.'
export const URL_NEEDED = 'Enter the job URL.'
export const PDF_NEEDED = 'Choose the job description PDF.'

export interface ManualApplicationDraft {
  source: JobSource
  url: string
  status: ManualStatus
  appliedAt: string
  note: string
}

export interface PickedFile {
  name: string
  size: number
}

export interface PdfPayload {
  name: string
  base64: string
}

export const emptyDraft = (today: string): ManualApplicationDraft =>
  ({ source: 'url', url: '', status: 'applied', appliedAt: today, note: '' })

/** The draft switched to the other input, with the URL it leaves behind cleared; the caller drops the picked file. */
export const withSource = (draft: ManualApplicationDraft, source: JobSource): ManualApplicationDraft =>
  ({ ...draft, source, url: '' })

export function pdfProblem(file: PickedFile | null): string | null {
  if (!file) return null
  if (!file.name.toLowerCase().endsWith('.pdf')) return 'Choose a .pdf file.'
  if (file.size > JOB_DESCRIPTION_MAX_BYTES) return `The PDF is larger than ${JOB_DESCRIPTION_MAX_MIB} MB.`
  return null
}

function sourceProblem(draft: ManualApplicationDraft, file: PickedFile | null): string | null {
  if (draft.source === 'pdf') return file ? pdfProblem(file) : PDF_NEEDED
  const url = draft.url.trim()
  if (url === '') return URL_NEEDED
  return safeUrl(url) ? null : 'Enter a job URL that starts with http:// or https://.'
}

/** The first thing that keeps the draft from being sent, or null when it is ready. */
export function draftProblem(draft: ManualApplicationDraft, file: PickedFile | null): string | null {
  const problem = sourceProblem(draft, file)
  if (problem !== null) return problem
  if (draft.status === 'applied' && !isEntryDate(draft.appliedAt)) return 'Pick the date you applied.'
  return null
}

/** The request body: only the chosen input, the URL or the PDF, is sent. */
export function manualApplicationBody(draft: ManualApplicationDraft, pdf: PdfPayload | null) {
  const note = draft.note.trim()
  return {
    status: draft.status,
    ...(draft.source === 'url' ? { url: draft.url.trim() } : {}),
    ...(draft.source === 'pdf' && pdf ? { pdf } : {}),
    ...(draft.status === 'applied' ? { applied_at: draft.appliedAt } : {}),
    ...(note === '' ? {} : { note }),
  }
}

const HTTP_CONFLICT = 409

/** The id of the application a refused duplicate already belongs to, or null for any other error. */
export function existingApplicationId(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== HTTP_CONFLICT) return null
  const id = (error.data as { existing_application_id?: unknown } | null)?.existing_application_id
  return typeof id === 'number' ? id : null
}
