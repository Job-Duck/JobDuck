import { stamp } from './format'
import type { NeedsYouKind, NeedsYouThread } from './types'
import { interviewTimeText } from './upcoming-interviews'
import { stageTypeLabel } from './stages'

export const NEEDS_YOU_MAIL_TITLE = 'Mail Waiting On You'

export const TO_CONFIRM = 'To Confirm'

export const NEEDS_YOU_KIND_ORDER: readonly NeedsYouKind[] = ['offers', 'interviews', 'assessments', 'recruiters']

const KIND_LABELS: Record<NeedsYouKind, string> = {
  offers: 'Offers',
  interviews: 'Interviews',
  assessments: 'Assessments',
  recruiters: 'Recruiters',
}

export const needsYouKindLabel = (kind: NeedsYouKind) => KIND_LABELS[kind]

export interface NeedsYouGroup {
  kind: NeedsYouKind
  label: string
  threads: NeedsYouThread[]
}

/** Threads grouped by kind in NEEDS_YOU_KIND_ORDER, keeping each group's order; kinds with no thread are left out. */
export function groupNeedsYou(threads: readonly NeedsYouThread[]): NeedsYouGroup[] {
  return NEEDS_YOU_KIND_ORDER
    .map((kind) => ({ kind, label: needsYouKindLabel(kind), threads: threads.filter((thread) => thread.kind === kind) }))
    .filter((group) => group.threads.length > 0)
}

export const groupHeading = (group: NeedsYouGroup) => `${group.label} (${group.threads.length})`

export const threadCount = (count: number) => `${count} ${count === 1 ? 'Thread' : 'Threads'}`

const DEFAULT_GMAIL_ACCOUNT = '0'

/** The thread in Gmail's web app, for the account it was sorted from; Gmail accepts an address in /u/. */
export function gmailThreadUrl(thread: Pick<NeedsYouThread, 'account' | 'thread_id'>): string {
  const account = thread.account?.trim() || DEFAULT_GMAIL_ACCOUNT
  return `https://mail.google.com/mail/u/${encodeURIComponent(account).replace(/%40/g, '@')}/#all/${encodeURIComponent(thread.thread_id)}`
}

/** An interview thread whose round was not recorded, so the user still has to confirm its date. */
export const needsRoundConfirm = (thread: Pick<NeedsYouThread, 'kind' | 'round'>) => thread.kind === 'interviews' && thread.round === null

export const UNKNOWN_SENDER = 'Unknown Company'

export function threadHeading(thread: Pick<NeedsYouThread, 'company' | 'application'>): { company: string; title: string | null } {
  return {
    company: thread.application?.company || thread.company || UNKNOWN_SENDER,
    title: thread.application?.title || null,
  }
}

/** The recorded round's type and date, or null when the thread has no round or the round has no date. */
export function roundText(thread: Pick<NeedsYouThread, 'round'>, locale?: string, timeZone?: string): string | null {
  if (!thread.round) return null
  const type = stageTypeLabel(thread.round.stage_type)
  return thread.round.scheduled_at ? `${type} · ${interviewTimeText(thread.round.scheduled_at, locale, timeZone)}` : type
}

export const sortedText = (thread: Pick<NeedsYouThread, 'checked_at'>) => `Sorted ${stamp(thread.checked_at)}`
