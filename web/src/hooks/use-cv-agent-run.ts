import { useCallback, useEffect, useReducer, useRef } from 'react'
import { type CvAgentBody, type CvAgentEvent, cvRunReducer, initialCvRun, streamCvAgent } from '@/lib/cv-agent'

export interface SavedCv {
  cvId: number
  parentId: number
}

/**
 * Runs one polish or tailor on the user's agent, with its progress, Cancel, and why it saved no CV; `start` resolves to the
 * CV it saved, or null.
 */
export function useCvAgentRun() {
  const [state, dispatch] = useReducer(cvRunReducer, initialCvRun)
  const controller = useRef<AbortController | null>(null)

  useEffect(() => () => controller.current?.abort(), [])

  const start = useCallback(async (body: CvAgentBody): Promise<SavedCv | null> => {
    controller.current?.abort()
    const abort = new AbortController()
    controller.current = abort
    dispatch({ type: 'start', mode: body.mode })
    let saved: SavedCv | null = null
    const onEvent = (event: CvAgentEvent) => {
      if (event.type === 'cv_result' && event.cvId !== null) saved = { cvId: event.cvId, parentId: event.parentId }
      dispatch({ type: 'event', event })
    }
    try {
      await streamCvAgent(body, onEvent, abort.signal)
      dispatch({ type: 'end' })
      return saved
    } catch (error) {
      if (abort.signal.aborted) dispatch({ type: 'cancel' })
      else dispatch({ type: 'fail', error })
      return null
    } finally {
      if (controller.current === abort) controller.current = null
    }
  }, [])

  const cancel = useCallback(() => {
    controller.current?.abort()
    dispatch({ type: 'cancel' })
  }, [])

  const reset = useCallback(() => dispatch({ type: 'reset' }), [])

  return { state, start, cancel, reset }
}
