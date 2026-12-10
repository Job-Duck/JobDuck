import { useSyncExternalStore } from 'react'
import type { ChatState } from '@/lib/agent-chat'
import { chatStore, type ChatStore } from '@/lib/agent-chat-store'

export function useAgentChat(scope: string): { store: ChatStore; state: ChatState } {
  const store = chatStore(scope)
  const state = useSyncExternalStore(store.subscribe, store.getState)
  return { store, state }
}
