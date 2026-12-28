// What identifies an assistant turn between a call and the next one of its conversation, and what of the turn is worth keeping. A caller is handed the words and
// the calls of a turn and sends them back; it is never handed the thinking, which is signed. The turn the caller sends back is found among the turns kept by the
// hash of those words and calls, which the library's finished message and the caller's own message both reduce to here. Plain TypeScript, no library import.
import { sha256, utf8 } from '../../../standards/llm/bytes.js'
import { MAX_CALL_ARGUMENTS, MAX_ID } from './stream-mapping.js'
import type { PiBlock } from './stream-mapping.js'

/** A block of a kept turn, in the shape the library takes back as a message of its own. Nothing else of the library's block is kept. */
export type KeptBlock =
  | { readonly type: 'thinking', readonly thinking: string, readonly thinkingSignature?: string, readonly redacted?: boolean }
  | { readonly type: 'text', readonly text: string }
  | { readonly type: 'toolCall', readonly id: string, readonly name: string, readonly arguments: Record<string, unknown> }

export interface TurnCall {
  readonly id: string
  readonly name: string
  readonly arguments: unknown
}

/** Keys in order, so a caller that wrote the arguments of a call out again in another order is still sending the same call. */
function canonical (value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/**
 * The hash of a turn: its words with every space taken out, and its calls in order (id, name, arguments as canonical JSON). The words are compared whole
 * and without spaces because a caller may hold them as one text or as the pieces they streamed in, drop a piece that was only a blank, or trim the turn,
 * and none of that is a turn the model did not write.
 */
export async function turnHash (texts: readonly string[], calls: readonly TurnCall[]): Promise<string> {
  const words = texts.join('').replace(/\s+/g, '')
  return await sha256(JSON.stringify([words, calls.map((call) => [call.id, call.name, canonical(call.arguments)])]))
}

export interface FinishedTurn {
  readonly hash: string
  readonly content: readonly KeptBlock[]
  /** What the content weighs in the store: its JSON, in bytes. */
  readonly bytes: number
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The turn a finished message stands as: the hash the caller's copy of it will have, and the blocks to give back, thinking included. Undefined when it holds
 * no thinking to give back (the turn is sent as before, with nothing lost), or when what a caller is handed of it is not all of it: a call whose id, name or
 * arguments `stream-mapping.ts` would have cut. A caller's copy would then differ from this one, and the calls it answers would not be the calls kept.
 */
export async function finishedTurn (blocks: readonly PiBlock[]): Promise<FinishedTurn | undefined> {
  const content: KeptBlock[] = []
  const texts: string[] = []
  const calls: TurnCall[] = []
  let thinks = false
  for (const block of blocks) {
    if (block.type === 'thinking' && typeof block.thinking === 'string') {
      thinks = true
      content.push({ type: 'thinking', thinking: block.thinking, ...(typeof block.thinkingSignature === 'string' ? { thinkingSignature: block.thinkingSignature } : {}), ...(block.redacted === true ? { redacted: true } : {}) })
    } else if (block.type === 'text' && typeof block.text === 'string') {
      texts.push(block.text)
      content.push({ type: 'text', text: block.text })
    } else if (block.type === 'toolCall' && typeof block.id === 'string' && typeof block.name === 'string') {
      const input = isObject(block.arguments) ? block.arguments : {}
      if (block.id.length > MAX_ID || block.name.length > MAX_ID || JSON.stringify(input).length > MAX_CALL_ARGUMENTS) return undefined
      calls.push({ id: block.id, name: block.name, arguments: input })
      content.push({ type: 'toolCall', id: block.id, name: block.name, arguments: input })
    } else {
      return undefined
    }
  }
  if (!thinks || (texts.join('').trim() === '' && calls.length === 0)) return undefined
  return { hash: await turnHash(texts, calls), content, bytes: utf8(JSON.stringify(content)).byteLength }
}
