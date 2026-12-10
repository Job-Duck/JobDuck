/**
 * Pending reasons that are codes rather than sentences: the dashboard shows each one's label and offers its actions.
 * `check_submission`: a submit may have gone through without a confirmation, so the user checks before anything is
 * submitted again.
 */
export const CHECK_SUBMISSION = 'check_submission'
export const PENDING_REASON_CODES = [CHECK_SUBMISSION] as const
export type PendingReasonCode = (typeof PENDING_REASON_CODES)[number]

export const PENDING_REASON_LABELS: Readonly<Record<PendingReasonCode, string>> = {
  check_submission: 'Check Submission',
}

/** The reason Not Submitted leaves: the application stays pending, and the agent applies to it again. */
export const NOT_SUBMITTED_REASON = 'Not submitted: you confirmed the last submit did not go through. Apply to it again.'

export const isPendingReasonCode = (reason: string | null | undefined): reason is PendingReasonCode =>
  (PENDING_REASON_CODES as readonly (string | null | undefined)[]).includes(reason)

export const pendingReasonText = (reason: string): string => (isPendingReasonCode(reason) ? PENDING_REASON_LABELS[reason] : reason)
