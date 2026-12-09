import { day, stamp } from './format'
import type { ApplicationRow } from './types'

export interface SubmissionRow {
  label: string
  value: string | null
  link: boolean
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const when = (value: string | null) => (value === null ? null : DATE_ONLY.test(value) ? day(value) : stamp(value))

type SubmissionApp = Pick<ApplicationRow, 'applied_via' | 'approval' | 'approved_at' | 'confirmation_url' | 'confirmation_ref'>

/** How an application was submitted, as read-only rows; null where nothing was recorded. */
export const submissionRows = (app: SubmissionApp): SubmissionRow[] => [
  { label: 'Applied Via', value: app.applied_via, link: false },
  { label: 'Approval', value: app.approval, link: false },
  { label: 'Approved At', value: when(app.approved_at), link: false },
  { label: 'Confirmation', value: app.confirmation_url, link: true },
  { label: 'Confirmation Ref', value: app.confirmation_ref, link: false },
]
