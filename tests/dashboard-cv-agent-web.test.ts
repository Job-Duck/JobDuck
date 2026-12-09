import { describe, expect, test } from 'bun:test'
import { CV_AGENT_PATH as SERVER_CV_AGENT_PATH } from '../src/dashboard/cv-agent-prompt'
import type { ResumeJSON } from '../src/engine/cv/resume'
import {
  CV_AGENT_PATH, changesLabel, cvChanges, cvRunReducer, initialCvRun, NO_RESULT_MESSAGE, streamCvAgent, toCvAgentEvent,
  type CvRunState,
} from '../web/src/lib/cv-agent'

const resume = (bullets: string[], summary = 'Builds things.'): ResumeJSON => ({
  schema_version: '1',
  header: { name: '<your name>', title: 'Engineer', summary, contact: {} as ResumeJSON['header']['contact'] },
  sections: [{ type: 'experience', category: 'experience', entries: [{ title: 'Engineer', organization: 'Acme', dates: '2020', bullets }] }],
})

const running: CvRunState = { status: 'running', mode: 'polish', steps: [] }

describe('the dashboard CV agent client', () => {
  test('posts to the server route', () => {
    expect(CV_AGENT_PATH).toBe(SERVER_CV_AGENT_PATH)
  })

  test('toCvAgentEvent reads cv_result frames and passes other events through', () => {
    expect(toCvAgentEvent({ type: 'cv_result', cvId: 4, parentId: 2, reason: null }))
      .toEqual({ type: 'cv_result', cvId: 4, parentId: 2, reason: null })
    expect(toCvAgentEvent({ type: 'cv_result', cvId: null, parentId: 2, reason: 'Nothing to change.' }))
      .toEqual({ type: 'cv_result', cvId: null, parentId: 2, reason: 'Nothing to change.' })
    expect(toCvAgentEvent({ type: 'cv_result', cvId: '4', parentId: 2, reason: null })).toBeNull()
    expect(toCvAgentEvent({ type: 'cv_result', cvId: 4, parentId: null, reason: null })).toBeNull()
    expect(toCvAgentEvent({ type: 'text', text: 'hi' })).toEqual({ type: 'text', text: 'hi' })
  })

  test('cvRunReducer tracks steps, then the saved CV or why none was saved', () => {
    const started = cvRunReducer(initialCvRun, { type: 'start', mode: 'polish' })
    expect(started).toEqual(running)
    const read = cvRunReducer(started, { type: 'event', event: { type: 'tool', name: 'mcp__jobduck__get_cv' } })
    expect(read).toEqual({ status: 'running', mode: 'polish', steps: ['Read CV'] })
    expect(cvRunReducer(read, { type: 'event', event: { type: 'tool', name: 'mcp__jobduck__get_cv' } })).toBe(read)
    expect(cvRunReducer(read, { type: 'event', event: { type: 'cv_result', cvId: 7, parentId: 3, reason: null } }))
      .toEqual({ status: 'saved', mode: 'polish', cvId: 7, parentId: 3 })
    expect(cvRunReducer(read, { type: 'event', event: { type: 'cv_result', cvId: null, parentId: 3, reason: 'Fits already.' } }))
      .toEqual({ status: 'unsaved', mode: 'polish', reason: 'Fits already.' })
  })

  test('cvRunReducer ends a run on cancel, error, or a stream with no result', () => {
    expect(cvRunReducer(running, { type: 'cancel' })).toEqual({ status: 'cancelled', mode: 'polish' })
    expect(cvRunReducer(running, { type: 'event', event: { type: 'error', message: 'boom' } }))
      .toEqual({ status: 'failed', mode: 'polish', message: 'boom' })
    expect(cvRunReducer(running, { type: 'end' })).toEqual({ status: 'failed', mode: 'polish', message: NO_RESULT_MESSAGE })
    const saved: CvRunState = { status: 'saved', mode: 'polish', cvId: 7, parentId: 3 }
    expect(cvRunReducer(saved, { type: 'end' })).toBe(saved)
    expect(cvRunReducer(saved, { type: 'reset' })).toEqual(initialCvRun)
  })

  test('cvChanges finds reworded, dropped and reordered bullets and a new summary', () => {
    const parent = resume(['Led A', 'Built B', 'Ran C'])
    const child = resume(['Ran C', 'Tightened: Led A'], 'Ships things.')
    const changes = cvChanges(parent, child)
    expect([...changes.changed]).toEqual(['Tightened: Led A'])
    expect(changes.dropped).toBe(1)
    expect(changes.summaryChanged).toBe(true)
    expect(changesLabel(changes)).toBe('1 Bullet Reworded · 1 Bullet Dropped · Summary Rewritten')
    const reordered = cvChanges(parent, resume(['Ran C', 'Led A', 'Built B']))
    expect(reordered.reordered).toBe(true)
    expect(changesLabel(reordered)).toBe('Bullets Reordered')
    expect(changesLabel(cvChanges(parent, parent))).toBe('No Changes')
  })

  test('streamCvAgent posts the body and reads the cv_result frame', async () => {
    const calls: { url: string; body: string }[] = []
    const frames = 'data: {"type":"tool","name":"mcp__jobduck__edit_cv"}\n\n'
      + 'data: {"type":"cv_result","cvId":9,"parentId":2,"reason":null}\n\ndata: {"type":"done"}\n\n'
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body) })
      return new Response(frames, { headers: { 'content-type': 'text/event-stream' } })
    }
    const events: unknown[] = []
    await streamCvAgent({ mode: 'tailor', posting_id: 5 }, (event) => events.push(event), undefined, fetchImpl as never)
    expect(calls).toEqual([{ url: CV_AGENT_PATH, body: JSON.stringify({ mode: 'tailor', posting_id: 5 }) }])
    expect(events).toContainEqual({ type: 'cv_result', cvId: 9, parentId: 2, reason: null })
  })
})
