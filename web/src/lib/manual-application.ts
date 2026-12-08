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
export const URL_OR_PDF_HINT = 'Add the job URL or a job description PDF; one of them is needed.'

export interface ManualApplicationDraft {
  company: string
  title: string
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
  ({ company: '', title: '', url: '', status: 'applied', appliedAt: today, note: '' })

export function pdfProblem(file: PickedFile | null): string | null {
  if (!file) return null
  if (!file.name.toLowerCase().endsWith('.pdf')) return 'Choose a .pdf file.'
  if (file.size > JOB_DESCRIPTION_MAX_BYTES) return `The PDF is larger than ${JOB_DESCRIPTION_MAX_MIB} MB.`
  return null
}

/** The first thing that keeps the draft from being sent, or null when it is ready. */
export function draftProblem(draft: ManualApplicationDraft, file: PickedFile | null): string | null {
  if (draft.company.trim() === '') return 'Enter the company.'
  if (draft.title.trim() === '') return 'Enter the title.'
  const url = draft.url.trim()
  if (url === '' && !file) return URL_OR_PDF_HINT
  if (url !== '' && !safeUrl(url)) return 'Enter a job URL that starts with http:// or https://.'
  if (draft.status === 'applied' && !isEntryDate(draft.appliedAt)) return 'Pick the date you applied.'
  return pdfProblem(file)
}

export function manualApplicationBody(draft: ManualApplicationDraft, pdf: PdfPayload | null) {
  const url = draft.url.trim()
  const note = draft.note.trim()
  return {
    company: draft.company.trim(),
    title: draft.title.trim(),
    status: draft.status,
    ...(url === '' ? {} : { url }),
    ...(pdf ? { pdf } : {}),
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
