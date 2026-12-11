import { type AgentEvent, type FetchLike, chatErrorMessage, postEventStream, toAgentEvent, toolLabel } from './agent-chat'
import type { ResumeJSON } from './cvs'

export const CV_AGENT_PATH = '/api/agent/cv'

/** What the dashboard asks the agent for: polish one CV, or tailor the Base CV (else the Current Profile) for a saved job. */
export type CvAgentBody = { mode: 'polish'; cv_id: number | string } | { mode: 'tailor'; posting_id: number }

export interface CvResultEvent {
  type: 'cv_result'
  cvId: number | null
  parentId: number
  reason: string | null
}

export type CvAgentEvent = AgentEvent | CvResultEvent

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function toCvAgentEvent(value: unknown): CvAgentEvent | null {
  if (!isRecord(value) || value.type !== 'cv_result') return toAgentEvent(value)
  const { cvId, parentId, reason } = value
  const validId = cvId === null || Number.isInteger(cvId)
  return validId && Number.isInteger(parentId) && (reason === null || typeof reason === 'string')
    ? { type: 'cv_result', cvId: cvId as number | null, parentId: parentId as number, reason: reason as string | null }
    : null
}

export function streamCvAgent(
  body: CvAgentBody, onEvent: (event: CvAgentEvent) => void, signal?: AbortSignal, fetchImpl?: FetchLike,
): Promise<void> {
  return postEventStream(CV_AGENT_PATH, body, toCvAgentEvent, onEvent, {
    ...(signal ? { signal } : {}),
    ...(fetchImpl ? { fetchImpl } : {}),
  })
}

/** A run's state: running with the steps the agent took so far, then the CV it saved, why it saved none, or its error. */
export type CvRunState =
  | { status: 'idle' }
  | { status: 'running'; mode: CvAgentBody['mode']; steps: string[] }
  | { status: 'saved'; mode: CvAgentBody['mode']; cvId: number; parentId: number }
  | { status: 'unsaved'; mode: CvAgentBody['mode']; reason: string }
  | { status: 'failed'; mode: CvAgentBody['mode']; message: string }
  | { status: 'cancelled'; mode: CvAgentBody['mode'] }

export type CvRunAction =
  | { type: 'start'; mode: CvAgentBody['mode'] }
  | { type: 'event'; event: CvAgentEvent }
  | { type: 'fail'; error: unknown }
  | { type: 'cancel' }
  | { type: 'end' }
  | { type: 'reset' }

export const NO_RESULT_MESSAGE = 'Your agent ended without saying whether it saved a CV.'

export const initialCvRun: CvRunState = { status: 'idle' }

export function cvRunReducer(state: CvRunState, action: CvRunAction): CvRunState {
  if (action.type === 'start') return { status: 'running', mode: action.mode, steps: [] }
  if (action.type === 'reset') return initialCvRun
  if (state.status !== 'running') return state
  const { mode } = state
  switch (action.type) {
    case 'cancel':
      return { status: 'cancelled', mode }
    case 'fail':
      return { status: 'failed', mode, message: chatErrorMessage(action.error) }
    case 'end':
      return { status: 'failed', mode, message: NO_RESULT_MESSAGE }
    case 'event': {
      const { event } = action
      if (event.type === 'tool') {
        const label = toolLabel(event.name)
        return state.steps.includes(label) ? state : { ...state, steps: [...state.steps, label] }
      }
      if (event.type === 'error') return { status: 'failed', mode, message: event.message }
      if (event.type !== 'cv_result') return state
      return event.cvId === null
        ? { status: 'unsaved', mode, reason: event.reason ?? NO_RESULT_MESSAGE }
        : { status: 'saved', mode, cvId: event.cvId, parentId: event.parentId }
    }
  }
}

const bulletTexts = (resume: ResumeJSON) =>
  resume.sections.flatMap((section) => (section.entries ?? []).flatMap((entry) => entry.bullets))

export interface CvChanges {
  /** The bullets of the new CV whose text its parent does not have: reworded ones. */
  changed: ReadonlySet<string>
  dropped: number
  reordered: boolean
  summaryChanged: boolean
}

/** What an edit changed against its parent: reworded bullets, how many were dropped, whether the rest moved, and the summary. */
export function cvChanges(parent: ResumeJSON, child: ResumeJSON): CvChanges {
  const before = bulletTexts(parent)
  const after = bulletTexts(child)
  const kept = new Set(before)
  const changed = new Set(after.filter((text) => !kept.has(text)))
  const unchanged = new Set(after.filter((text) => kept.has(text)))
  const beforeOrder = before.filter((text) => unchanged.has(text))
  const afterOrder = after.filter((text) => unchanged.has(text))
  return {
    changed,
    dropped: Math.max(0, before.length - after.length),
    reordered: beforeOrder.some((text, index) => afterOrder[index] !== text),
    summaryChanged: parent.header.summary.trim() !== child.header.summary.trim(),
  }
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

export function changesLabel({ changed, dropped, reordered, summaryChanged }: CvChanges): string {
  const parts = [
    changed.size > 0 ? `${plural(changed.size, 'Bullet')} Reworded` : null,
    dropped > 0 ? `${plural(dropped, 'Bullet')} Dropped` : null,
    reordered ? 'Bullets Reordered' : null,
    summaryChanged ? 'Summary Rewritten' : null,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : 'No Changes'
}
