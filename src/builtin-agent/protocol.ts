// What the built-in agent's two pages say to each other over a BroadcastChannel of their shared session: the hidden page that holds the
// conversations and asks the model, and the panel the person types in. Pure: the parsers take what arrives and return a message or null.
import { MAX_MESSAGE_CHARS } from './bounds.js'
import type { ConversationSummary, StoredConversation } from './bounds.js'
import type { Usage } from './store.js'

export const CHANNEL = 'orivon-agent'

/** Why an answer could not be given. */
export type FailureCode = 'no-model' | 'busy' | 'full' | 'too-long' | 'provider' | 'unavailable'

export type PanelMessage =
  | { readonly type: 'hello' }
  | { readonly type: 'open', readonly id: string }
  | { readonly type: 'send', readonly id: string | null, readonly text: string }
  | { readonly type: 'stop' }
  | { readonly type: 'remove', readonly id: string }

export type HostMessage =
  /** The page has just come up: a panel that opened before it says hello again. */
  | { readonly type: 'up' }
  | { readonly type: 'ready', readonly busy: string | null }
  | { readonly type: 'list', readonly conversations: readonly ConversationSummary[], readonly usage: Usage }
  | { readonly type: 'conversation', readonly conversation: StoredConversation, readonly streaming: string }
  | { readonly type: 'delta', readonly id: string, readonly text: string }
  | { readonly type: 'done', readonly id: string, readonly stopReason: string }
  | { readonly type: 'failed', readonly id: string | null, readonly code: FailureCode, readonly message: string }
  | { readonly type: 'notice', readonly text: string }

const MAX_ID_CHARS = 128

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_CHARS

/** What the panel asked, or null for anything else: the host answers nothing it cannot read. */
export function parsePanelMessage (data: unknown): PanelMessage | null {
  if (!isRecord(data)) return null
  switch (data.type) {
    case 'hello': return { type: 'hello' }
    case 'stop': return { type: 'stop' }
    case 'open': return isId(data.id) ? { type: 'open', id: data.id } : null
    case 'remove': return isId(data.id) ? { type: 'remove', id: data.id } : null
    case 'send':
      if (typeof data.text !== 'string' || data.text.trim() === '' || data.text.length > MAX_MESSAGE_CHARS) return null
      if (data.id !== null && !isId(data.id)) return null
      return { type: 'send', id: data.id, text: data.text }
    default: return null
  }
}

const isSummary = (value: unknown): value is ConversationSummary =>
  isRecord(value) && typeof value.id === 'string' && typeof value.title === 'string' && typeof value.updatedAt === 'number' && typeof value.messages === 'number'

const isConversation = (value: unknown): value is StoredConversation =>
  isRecord(value) && typeof value.id === 'string' && typeof value.title === 'string' && typeof value.createdAt === 'number' &&
  typeof value.updatedAt === 'number' && Array.isArray(value.messages) &&
  value.messages.every((message) => isRecord(message) && (message.role === 'user' || message.role === 'assistant') && typeof message.text === 'string')

const FAILURES: readonly string[] = ['no-model', 'busy', 'full', 'too-long', 'provider', 'unavailable']

/** What the hidden page said, or null for anything else. */
export function parseHostMessage (data: unknown): HostMessage | null {
  if (!isRecord(data)) return null
  switch (data.type) {
    case 'up': return { type: 'up' }
    case 'ready': return { type: 'ready', busy: typeof data.busy === 'string' ? data.busy : null }
    case 'list': {
      const usage = data.usage
      if (!Array.isArray(data.conversations) || !data.conversations.every(isSummary) || !isRecord(usage)) return null
      if (typeof usage.conversations !== 'number' || typeof usage.bytes !== 'number') return null
      return { type: 'list', conversations: data.conversations, usage: { conversations: usage.conversations, bytes: usage.bytes } }
    }
    case 'conversation':
      return isConversation(data.conversation) ? { type: 'conversation', conversation: data.conversation, streaming: typeof data.streaming === 'string' ? data.streaming : '' } : null
    case 'delta': return typeof data.id === 'string' && typeof data.text === 'string' ? { type: 'delta', id: data.id, text: data.text } : null
    case 'done': return typeof data.id === 'string' && typeof data.stopReason === 'string' ? { type: 'done', id: data.id, stopReason: data.stopReason } : null
    case 'failed':
      if (typeof data.code !== 'string' || !FAILURES.includes(data.code) || typeof data.message !== 'string') return null
      return { type: 'failed', id: typeof data.id === 'string' ? data.id : null, code: data.code as FailureCode, message: data.message }
    case 'notice': return typeof data.text === 'string' ? { type: 'notice', text: data.text } : null
    default: return null
  }
}
