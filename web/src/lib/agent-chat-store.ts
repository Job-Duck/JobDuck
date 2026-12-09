import {
  chatErrorMessage,
  chatReducer,
  chatStorageKey,
  restoreChat,
  startLabel,
  streamAugment,
  type AugmentStart,
  type ChatAction,
  type ChatState,
  type FetchLike,
  type OpenedSession,
} from './agent-chat'

export interface ChatStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface ChatStore {
  getState(): ChatState
  subscribe(listener: () => void): () => void
  onDone(listener: () => void): () => void
  send(message: string, start?: AugmentStart): Promise<void>
  stop(): void
  reset(): void
  fieldSaved(message: number, key: string): void
  openSession(session: OpenedSession): void
}

export interface ChatStoreOptions {
  storage?: ChatStorage | null
  fetchImpl?: FetchLike
}

function quietly(write: () => void) {
  try {
    write()
  } catch {
    return
  }
}

function readStorage(storage: ChatStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function createChatStore(scope: string, options: ChatStoreOptions = {}): ChatStore {
  const storage = options.storage ?? null
  const key = chatStorageKey(scope)
  let state = restoreChat(readStorage(storage, key))
  let controller: AbortController | null = null
  const listeners = new Set<() => void>()
  const doneListeners = new Set<() => void>()

  const dispatch = (action: ChatAction) => {
    const next = chatReducer(state, action)
    if (next === state) return
    state = next
    if (storage) quietly(() => (state.messages.length === 0 && state.sessionId === null ? storage.removeItem(key) : storage.setItem(key, JSON.stringify(state))))
    for (const listener of listeners) listener()
  }

  const send = async (text: string, start?: AugmentStart) => {
    const message = text.trim()
    if ((message === '' && !start) || state.running) return
    const abort = new AbortController()
    controller = abort
    const { sessionId, run } = state
    dispatch({ type: 'send', message: start ? [startLabel(start), message].filter(Boolean).join('\n') : message })
    try {
      await streamAugment({ message, sessionId, run: sessionId ? run : null, ...(start ? { start } : {}) }, (event) => {
        if (controller !== abort) return
        dispatch({ type: 'event', event })
        if (event.type === 'done') for (const listener of doneListeners) listener()
      }, abort.signal, options.fetchImpl, (used) => {
        if (controller === abort) dispatch({ type: 'run', run: used })
      })
      if (controller === abort) dispatch({ type: 'end' })
    } catch (error) {
      if (controller === abort) dispatch(abort.signal.aborted ? { type: 'stopped' } : { type: 'fail', message: chatErrorMessage(error) })
    } finally {
      if (controller === abort) controller = null
    }
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onDone: (listener) => {
      doneListeners.add(listener)
      return () => doneListeners.delete(listener)
    },
    send,
    stop: () => controller?.abort(),
    reset: () => {
      const running = controller
      controller = null
      running?.abort()
      dispatch({ type: 'reset' })
    },
    fieldSaved: (message, field) => dispatch({ type: 'field-saved', message, key: field }),
    openSession: (session) => dispatch({ type: 'open-session', session }),
  }
}

const stores = new Map<string, ChatStore>()

function browserStorage(): ChatStorage | null {
  try {
    return (globalThis as { localStorage?: ChatStorage }).localStorage ?? null
  } catch {
    return null
  }
}

export function chatStore(scope: string): ChatStore {
  let store = stores.get(scope)
  if (!store) {
    store = createChatStore(scope, { storage: browserStorage() })
    stores.set(scope, store)
  }
  return store
}
