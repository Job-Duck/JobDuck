import { MS_PER_MINUTE, MS_PER_SECOND } from '../common/time'

/** The user's first real sort read 72 threads in about 108 s on 2026-12-10. */
export const MEASURED_SECONDS_PER_THREAD = 1.5
/** Room for the get_thread, check_mail_evidence and record_mail_threads calls every thread now makes, which that run did not. */
export const PER_THREAD_SAFETY_FACTOR = 4
/** A run stops reading new threads after this many; the ledger leaves the rest for the next sort. */
export const MAX_THREADS_PER_SORT = 250
/** The Inbox search, the labels and the classifier subagent's start. */
export const SORT_MAIL_SETUP_SECONDS = 120

export const SORT_MAIL_TIMEOUT_MS =
  (SORT_MAIL_SETUP_SECONDS + MAX_THREADS_PER_SORT * MEASURED_SECONDS_PER_THREAD * PER_THREAD_SAFETY_FACTOR) * MS_PER_SECOND

/** The precheck only waits for the host's init line, which comes before the model's first turn. */
export const MAIL_PRECHECK_TIMEOUT_MS = MS_PER_MINUTE
