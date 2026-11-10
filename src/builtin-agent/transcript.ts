// The messages a conversation already holds, as the loop's transcript: the words the person and the agent exchanged before the task began. What a
// task did (its steps, tool calls and results) is not carried into a later one; the answer that task gave is.
import type { Message } from '@earendil-works/pi-ai'
import { MAX_CONTEXT_MESSAGES } from './answer.js'
import type { StoredMessage } from './bounds.js'

const NO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }

/** The newest messages of `history` that leave room for the one that starts the task. */
export function historyMessages (history: readonly StoredMessage[], at: number): Message[] {
  return history.slice(-(MAX_CONTEXT_MESSAGES - 1)).map((message): Message => message.role === 'user'
    ? { role: 'user', content: message.text, timestamp: at }
    : { role: 'assistant', content: [{ type: 'text', text: message.text }], api: 'orivon-llm', provider: 'orivon', model: 'LLM_0_1', usage: NO_USAGE, stopReason: 'stop', timestamp: at })
}
