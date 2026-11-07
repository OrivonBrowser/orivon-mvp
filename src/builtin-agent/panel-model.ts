// What the built-in agent's panel shows, as a function of what has happened: the messages of its hidden page and what the person pressed.
// Pure, so the rules (which conversation an answer belongs to, when the person can send or must stop) run under plain vitest.
import { MAX_CONVERSATIONS, MAX_STORED_BYTES } from './bounds.js'
import type { ConversationSummary, StoredConversation } from './bounds.js'
import type { HostMessage } from './protocol.js'
import type { Usage } from './store.js'

export interface PanelState {
  readonly view: 'chat' | 'list'
  readonly connected: boolean
  readonly conversations: readonly ConversationSummary[]
  readonly usage: Usage | null
  /** The conversation on show; null is one the person has not started yet. */
  readonly current: StoredConversation | null
  /** The answer being written, for the conversation it belongs to. */
  readonly streaming: { readonly id: string, readonly text: string } | null
  /** A request is out: the person can stop it and cannot send another. */
  readonly busy: boolean
  readonly notice: string | null
  readonly error: string | null
}

export type PanelEvent =
  | { readonly kind: 'host', readonly message: HostMessage }
  | { readonly kind: 'sent' }
  | { readonly kind: 'new' }
  | { readonly kind: 'show', readonly view: 'chat' | 'list' }
  | { readonly kind: 'dismiss' }

export const INITIAL: PanelState = { view: 'chat', connected: false, conversations: [], usage: null, current: null, streaming: null, busy: false, notice: null, error: null }

function fromHost (state: PanelState, message: HostMessage): PanelState {
  switch (message.type) {
    case 'up': return state
    case 'ready': return { ...state, connected: true, busy: message.busy !== null }
    case 'list': {
      // A conversation on show that the list no longer holds was deleted, by the person or to make room.
      const current = state.current !== null && message.conversations.some((each) => each.id === state.current?.id) ? state.current : null
      return { ...state, connected: true, conversations: message.conversations, usage: message.usage, current, streaming: current === null ? null : state.streaming }
    }
    case 'conversation':
      return {
        ...state,
        view: 'chat',
        current: message.conversation,
        streaming: message.streaming === '' ? null : { id: message.conversation.id, text: message.streaming }
      }
    case 'delta':
      if (state.current?.id !== message.id) return state
      return { ...state, streaming: { id: message.id, text: `${state.streaming?.id === message.id ? state.streaming.text : ''}${message.text}` } }
    case 'done': return { ...state, busy: false, streaming: state.streaming?.id === message.id ? null : state.streaming }
    case 'failed': return { ...state, busy: false, error: message.message, streaming: message.id !== null && state.streaming?.id === message.id ? null : state.streaming }
    case 'notice': return { ...state, notice: message.text }
  }
}

export function reduce (state: PanelState, event: PanelEvent): PanelState {
  switch (event.kind) {
    case 'host': return fromHost(state, event.message)
    case 'sent': return { ...state, busy: true, error: null }
    case 'new': return { ...state, view: 'chat', current: null, streaming: null, error: null }
    case 'show': return { ...state, view: event.view }
    case 'dismiss': return { ...state, notice: null, error: null }
  }
}

export interface Shown {
  readonly role: 'user' | 'assistant'
  readonly text: string
  /** Still being written. */
  readonly live: boolean
  readonly cut: boolean
}

/** The messages of the conversation on show, with the answer being written at the end. */
export function shownMessages (state: PanelState): readonly Shown[] {
  const kept = (state.current?.messages ?? []).map((message): Shown => ({ role: message.role, text: message.text, live: false, cut: message.cut === true }))
  return state.streaming !== null && state.streaming.id === state.current?.id ? [...kept, { role: 'assistant', text: state.streaming.text, live: true, cut: false }] : kept
}

/** Whether the person has sent a message that no answer has come for yet, and nothing has been written. */
export const waiting = (state: PanelState): boolean => state.busy && state.streaming === null

const kib = (bytes: number): string => bytes < 1024 ? `${String(bytes)} B` : `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KiB`

/** How much the agent keeps, against what it may keep. */
export function usageLine (usage: Usage | null): string {
  if (usage === null) return ''
  return `${String(usage.conversations)} of ${String(MAX_CONVERSATIONS)} conversations, ${kib(usage.bytes)} of ${String(MAX_STORED_BYTES / (1024 * 1024))} MiB`
}
