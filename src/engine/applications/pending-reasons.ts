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

/**
 * What a whole group of pending applications can be cleared with: `close` closes each as deny_by_candidate, `ready`
 * keeps it pending for the agent to resume, `applied_myself` records that the user applied by hand.
 */
export const PENDING_ACTIONS = ['close', 'ready', 'applied_myself'] as const
export type PendingAction = (typeof PENDING_ACTIONS)[number]

interface PendingBlockerSpec {
  label: string
  actions: readonly PendingAction[]
}

const ALL_ACTIONS = PENDING_ACTIONS

/**
 * Why a pending application waits, one code each; `answer` names the question in `pending_key`. Migration
 * 030_pending_blocker.sql keeps the same list in its CHECK constraint.
 */
export const PENDING_BLOCKERS = {
  answer: { label: 'Answer Needed', actions: ALL_ACTIONS },
  verification: { label: 'Verification Needed', actions: ALL_ACTIONS },
  user_action: { label: 'User Action Needed', actions: ALL_ACTIONS },
  essay_approval: { label: 'Essay Approval', actions: ALL_ACTIONS },
  cv_approval: { label: 'CV Approval', actions: ALL_ACTIONS },
  gap_proposal: { label: 'Gap Proposal', actions: ALL_ACTIONS },
  posting_closed: { label: 'Posting Closed', actions: ['close'] },
  not_eligible: { label: 'Not Eligible', actions: ['close', 'applied_myself'] },
  poor_fit: { label: 'Poor Fit', actions: ALL_ACTIONS },
  check_submission: { label: PENDING_REASON_LABELS.check_submission, actions: ALL_ACTIONS },
  review: { label: 'Review Before Submit', actions: ALL_ACTIONS },
  ready: { label: 'Ready To Resume', actions: ['close', 'applied_myself'] },
  other: { label: 'Other', actions: ALL_ACTIONS },
} as const satisfies Record<string, PendingBlockerSpec>

export type PendingBlocker = keyof typeof PENDING_BLOCKERS
export const PENDING_BLOCKER_CODES = Object.keys(PENDING_BLOCKERS) as [PendingBlocker, ...PendingBlocker[]]

/** The blocker that needs a `pending_key` naming the question. */
export const ANSWER_BLOCKER = 'answer' satisfies PendingBlocker
export const READY_BLOCKER = 'ready' satisfies PendingBlocker
/** A `pending_key` of this form names a `[apply]` setting in settings.toml. */
export const APPLY_SETTINGS_PREFIX = 'apply.'
/** A `pending_key` of this form names an `[apply.answers]` entry; any other names a profile field or a short slug. */
export const APPLY_ANSWERS_PREFIX = `${APPLY_SETTINGS_PREFIX}answers.`

/** A `pending_key` of this form names an `[apply.consents]` entry, held while that consent is not given. */
export const APPLY_CONSENTS_PREFIX = `${APPLY_SETTINGS_PREFIX}consents.`
/** The consent value that answers a consent hold: only a consent turned on lets the form go ahead. */
export const CONSENT_GIVEN = true

/** Hold keys older or looser than the setting that answers them: an alias is answered when its target is. */
export const ANSWER_KEY_ALIASES: Readonly<Record<string, string>> = {
  accommodations: 'apply.interview_accommodations',
  knows_employee: 'apply.knows_employee',
}

/**
 * Hold keys a rule in the apply skill's references/form-questions.md always derives, so they are answered with nothing
 * stored: where the posting was found, a blank middle name, and the profile's email or phone as the contact channel.
 */
export const RULE_ANSWERED_KEYS: ReadonlySet<string> = new Set([
  'heard_about_us', 'apply.answers.heard_about_us', 'middle_name',
  'contact_channel', 'apply.answers.contact_channel', 'apply.answers.update_channel',
])

export const isPendingBlocker = (value: unknown): value is PendingBlocker =>
  typeof value === 'string' && Object.hasOwn(PENDING_BLOCKERS, value)

export const pendingBlockerLabel = (blocker: PendingBlocker): string => PENDING_BLOCKERS[blocker].label

export const blockerAllows = (blocker: PendingBlocker, action: PendingAction): boolean =>
  (PENDING_BLOCKERS[blocker].actions as readonly PendingAction[]).includes(action)

/** The blocker a caller that names none gets: the reason's own code, Not Submitted's resume, else other. */
export function defaultPendingBlocker(reason: string): PendingBlocker {
  if (reason === CHECK_SUBMISSION) return 'check_submission'
  if (reason === NOT_SUBMITTED_REASON) return READY_BLOCKER
  return 'other'
}
