// How much of a model's context a conversation takes, and what a call to `LLM_0_1`'s `respond` carries for it. The browser has no tokenizer for
// the model a person connected, so the count is an estimate that errs high: a conversation the estimate fits is one the model takes, and the page
// reads a quota error before anything is sent, never a refusal from the provider after.

import { USE_LIMITS } from '../../contracts/index.js'
import type { WireMessage, WirePart } from './language-model-wire.js'

/** A token is counted at three bytes of UTF-8: English text runs near four, other scripts nearer two. */
const BYTES_PER_TOKEN = 3
/** What one image takes, whatever its size: a typical photograph is a little over a thousand tokens. */
export const IMAGE_TOKENS = 1_600
/** What the frame around one message takes. */
const MESSAGE_TOKENS = 4
/** Bytes one call may carry, less room for the request's own framing. */
export const CALL_BYTES = USE_LIMITS.callPayloadBytes - 16_384

/** The tokens one part takes. */
export function tokensOfPart (part: WirePart): number {
  return part.type === 'image' ? IMAGE_TOKENS : Math.ceil(new TextEncoder().encode(part.text).length / BYTES_PER_TOKEN)
}

export function tokensOfMessage (message: WireMessage): number {
  return message.parts.reduce((sum, part) => sum + tokensOfPart(part), MESSAGE_TOKENS)
}

/** The tokens a conversation takes: the system prompt, if any, and every message. */
export function tokensOf (system: string | undefined, messages: readonly WireMessage[]): number {
  const frame = system === undefined ? 0 : tokensOfPart({ type: 'text', text: system }) + MESSAGE_TOKENS
  return messages.reduce((sum, message) => sum + tokensOfMessage(message), frame)
}

/** The bytes a conversation puts in one call. */
export function bytesOf (system: string | undefined, messages: readonly WireMessage[]): number {
  const encoder = new TextEncoder()
  let bytes = system === undefined ? 0 : encoder.encode(system).length
  for (const message of messages) for (const part of message.parts) bytes += part.type === 'image' ? part.data.length : encoder.encode(part.text).length
  return bytes
}

/** The request `respond` takes: the model chosen, the system prompt as `instructions`, and the conversation with neighbours of one role joined into one message. */
export function respondRequest (model: string, system: string | undefined, messages: readonly WireMessage[]): Record<string, unknown> {
  const input: Array<{ role: 'user' | 'assistant', parts: unknown[] }> = []
  for (const message of messages) {
    if (message.role === 'system') continue
    const parts = message.parts.map((part) => part.type === 'image' ? { type: 'image', mediaType: part.mediaType, data: part.data } : { type: 'text', text: part.text })
    const last = input.at(-1)
    if (last?.role === message.role) last.parts.push(...parts)
    else input.push({ role: message.role, parts })
  }
  return { model, ...(system === undefined ? {} : { instructions: system }), input }
}
