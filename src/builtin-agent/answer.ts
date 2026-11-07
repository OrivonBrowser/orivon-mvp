// One request to the person's AI model and the reading of its answer. The agent makes this request and nothing else: no tools, no loop.
// Pure over the stream it is handed, so the tests drive it with a stream of their own.
import { MAX_ANSWER_CHARS, MAX_OUTPUT_TOKENS } from './bounds.js'
import type { StoredMessage } from './bounds.js'

export const MODEL_CODE = 'LLM_0_1'

export const INSTRUCTIONS = 'You are the assistant built into the Orivon browser. Answer the person briefly and plainly. You can only talk: you cannot open pages, read files or act for the person.'

/** The newest messages a request carries; the code allows 1024 in all. */
export const MAX_CONTEXT_MESSAGES = 200

export interface ModelRequest {
  readonly instructions: string
  readonly maxOutputTokens: number
  readonly conversationId: string
  readonly input: ReadonlyArray<{ readonly role: 'user' | 'assistant', readonly parts: ReadonlyArray<{ readonly type: 'text', readonly text: string }> }>
}

export function requestOf (messages: readonly StoredMessage[], conversationId: string): ModelRequest {
  return {
    instructions: INSTRUCTIONS,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    conversationId,
    input: messages.slice(-MAX_CONTEXT_MESSAGES).map((message) => ({ role: message.role, parts: [{ type: 'text' as const, text: message.text }] }))
  }
}

/** The shape of the stream `respond` gives (a `CodeStream`): its items, the final value, and the way to withdraw. */
export interface ModelStream extends AsyncIterable<unknown> {
  readonly result: Promise<unknown>
  cancel: () => void
}

export interface Answered {
  readonly text: string
  /** `end`, `length`, `refused`, `cancelled`, or `failed`. */
  readonly stopReason: string
  /** The answer stops short: the person pressed Stop, it ran past the cap, or the stream failed. */
  readonly cut: boolean
  /** The code of the error that ended the stream, when one did. */
  readonly error?: string
}

const codeOf = (error: unknown): string => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : 'unavailable'
}

const textOf = (item: unknown): string => {
  if (typeof item !== 'object' || item === null) return ''
  const { type, text } = item as { type?: unknown, text?: unknown }
  return type === 'text' && typeof text === 'string' ? text : ''
}

/**
 * Reads `stream` to its end, handing each piece of text to `onText` as it comes. `stopped` says the person pressed Stop (the caller has
 * cancelled the stream then); an answer past `MAX_ANSWER_CHARS` is cut and the stream withdrawn.
 */
export async function readAnswer (stream: ModelStream, onText: (piece: string) => void, stopped: () => boolean): Promise<Answered> {
  let text = ''
  try {
    for await (const item of stream) {
      const room = MAX_ANSWER_CHARS - text.length
      const piece = textOf(item).slice(0, room)
      if (piece !== '') { text += piece; onText(piece) }
      if (text.length >= MAX_ANSWER_CHARS) {
        stream.cancel()
        return { text, stopReason: 'length', cut: true }
      }
    }
    if (stopped()) return { text, stopReason: 'cancelled', cut: true }
    const final = await stream.result
    const reason = typeof final === 'object' && final !== null ? (final as { stopReason?: unknown }).stopReason : undefined
    const stopReason = typeof reason === 'string' ? reason : 'end'
    return { text, stopReason, cut: stopReason !== 'end' }
  } catch (error) {
    if (stopped()) return { text, stopReason: 'cancelled', cut: true }
    return { text, stopReason: 'failed', cut: true, error: codeOf(error) }
  }
}

/** What the person is told when the model could not answer, by the code the browser gave. */
export function describeFailure (code: string): string {
  switch (code) {
    case 'denied': return 'The agent is not allowed to use your AI model. You can allow it on orivon://integrations.'
    case 'limit': return 'The budget your AI model may spend for the agent is used up.'
    case 'timeout': return 'Your AI model took too long to answer.'
    default: return 'Your AI model did not answer.'
  }
}
