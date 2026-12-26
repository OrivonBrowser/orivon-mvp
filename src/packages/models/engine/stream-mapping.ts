// The library's stream of events as the items and the final value of `LLM_0_1`. Structural over the few fields of an event it reads, so it
// names no library type and a test drives it with plain objects. What goes wrong is raised as a `PiStreamFailure` for the provider to classify
// with what the wire showed; this file never decides why a call failed, only that it did.
import { createKeepAlive, keepingAlive } from '../../../standards/llm/keep-alive.js'
import type { KeepAlive, KeepOptions } from '../../../standards/llm/keep-alive.js'
import type { ModelFinal, ModelItem, ModelUsage, StopReason } from '../../../standards/llm/model-types.js'

/** The most text one item may carry (`llm-0-1.json`). */
export const MAX_ITEM_TEXT = 16384
/** The most characters of arguments one tool call may carry, and the longest id or name. */
export const MAX_CALL_ARGUMENTS = 65000
export const MAX_ID = 64
const MAX_TOKENS = 1_000_000_000

export interface PiUsage {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly reasoning?: number | undefined
}

/** One block of the library's finished message: only the fields `replay-turns.ts` reads are named. */
export interface PiBlock {
  readonly type: string
  readonly text?: string
  readonly thinking?: string
  readonly thinkingSignature?: string
  readonly redacted?: boolean
  readonly id?: string
  readonly name?: string
  readonly arguments?: unknown
}

export interface PiMessage {
  readonly stopReason: string
  readonly errorMessage?: string | undefined
  readonly usage: PiUsage
  /** The blocks of a finished message in order, thinking among them. `mapPiEvents` never reads them: they are not an item of the code, and they carry a signature. */
  readonly content?: readonly PiBlock[]
}

export interface PiToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: unknown
}

/** One event of the library's stream: only the fields this file reads are named. */
export interface PiEvent {
  readonly type: string
  /** On the events of a block of the message: its place in the message's blocks. */
  readonly contentIndex?: number
  /** On a block's end: the words it holds. */
  readonly content?: string
  /** The message as far as it is written: the blocks, which a thinking block's end reads to see whether the library marked it redacted, and the count so far, which only some services give before the end. */
  readonly partial?: { readonly content?: readonly PiBlock[], readonly usage?: PiUsage }
  readonly delta?: string
  readonly toolCall?: PiToolCall
  readonly reason?: string
  readonly message?: PiMessage
  readonly error?: PiMessage
  /** On an `error` event: the library found that the conversation does not fit the model. */
  readonly overflow?: boolean
}

/** The stream ended in a failure, or without a stop at all. `message` is what the library said; `usage` is what it had counted. */
export class PiStreamFailure extends Error {
  readonly usage: ModelUsage
  readonly overflow: boolean
  constructor (message: string, usage: ModelUsage, overflow = false) {
    super(message)
    this.name = 'PiStreamFailure'
    this.usage = usage
    this.overflow = overflow
  }
}

/** A stop the model made on purpose by saying it will not answer: the library reports it as an error with these words. */
const REFUSAL = /content_filter|refused to complete|stopped with: sensitive|finish_reason: (?:safety|blocklist|prohibited_content|spii|recitation|refusal)/i

const whole = (count: number | undefined): number => Math.min(MAX_TOKENS, Math.max(0, Math.round(Number.isFinite(count) ? count as number : 0)))

/** The tokens the library counted, as `LLM_0_1` counts them: the input includes what was read from or written to a cache. */
export function usageOf (usage: PiUsage): ModelUsage {
  return {
    inputTokens: whole(usage.input + usage.cacheRead + usage.cacheWrite),
    outputTokens: whole(usage.output),
    ...(usage.cacheRead > 0 ? { cachedInputTokens: whole(usage.cacheRead) } : {}),
    ...(usage.reasoning === undefined || usage.reasoning <= 0 ? {} : { reasoningTokens: whole(usage.reasoning) })
  }
}

const STOPS: Readonly<Record<string, StopReason>> = { stop: 'end', length: 'length', toolUse: 'tool' }

function* slices (type: 'text' | 'reasoning', text: string): Generator<ModelItem> {
  for (let at = 0; at < text.length; at += MAX_ITEM_TEXT) yield { type, text: text.slice(at, at + MAX_ITEM_TEXT) }
}

/** A tool call of the library as an item, or undefined when its arguments are more than an item may carry. */
function callItem (call: PiToolCall): ModelItem | undefined {
  const text = JSON.stringify(call.arguments ?? {})
  if (text.length > MAX_CALL_ARGUMENTS) return undefined
  // Some servers give a call no id, and some models write a name with characters no tool has: the caller can then answer that there is no such tool.
  const id = call.id === '' ? `call_${crypto.randomUUID()}` : call.id.slice(0, MAX_ID)
  return { type: 'toolCall', id, name: call.name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, MAX_ID), arguments: text }
}

/**
 * Reads the library's events and yields the items; returns the final value. A stream the person's signal ended is `cancelled` with what was
 * counted; a model that refused is `refused`; a call whose arguments are too long to carry ends the answer as `length` without it, once the service has said its count. Any other
 * failure, or a stream that ends without a stop, is a `PiStreamFailure`. A thinking block that ends with none of its words streamed, because the
 * service sent it with no text or redacted it, is one reasoning item with no text, at its place: the model thought and its words are not shared. While
 * the model sends a piece of thinking with no words, or a piece of a tool call that is an item only whole, nothing goes out for it: a usage item does now and
 * then instead (`keep-alive.ts`), with the count the library gave so far, or none.
 */
export function mapPiEvents (events: AsyncIterable<PiEvent>, signal: AbortSignal, keep: KeepOptions = {}): AsyncGenerator<ModelItem, ModelFinal> {
  const alive = createKeepAlive(keep)
  return keepingAlive(readEvents(events, signal, alive), alive)
}

/** The usage item for a model at work whose output is no item yet, if one is due. */
function * quiet (alive: KeepAlive, event: PiEvent): Generator<ModelItem> {
  const kept = alive.due(soFar(event))
  if (kept !== undefined) yield kept
}

/** The count of the message so far, as far as the library gave it: none is the count of nothing. */
const soFar = (event: PiEvent): ModelUsage => event.partial?.usage === undefined ? { inputTokens: 0, outputTokens: 0 } : usageOf(event.partial.usage)

async function * readEvents (events: AsyncIterable<PiEvent>, signal: AbortSignal, alive: KeepAlive): AsyncGenerator<ModelItem, ModelFinal> {
  let calls = 0
  /** The thinking blocks that are open, by their place in the message, each with whether any of its words has streamed. */
  const thinking = new Map<number, boolean>()
  /** A call too long to carry ended the answer: nothing more is an item, and the stream is read on for the count the service gives at its end. */
  let tooLong = false
  for await (const event of events) {
    if (tooLong && event.type !== 'done' && event.type !== 'error') yield * quiet(alive, event)
    else if (event.type === 'text_delta' && event.delta !== undefined) yield * slices('text', event.delta)
    else if (event.type === 'thinking_start' && event.contentIndex !== undefined) thinking.set(event.contentIndex, false)
    else if (event.type === 'thinking_delta' && event.delta !== undefined) {
      if (event.delta !== '' && event.contentIndex !== undefined && thinking.has(event.contentIndex)) thinking.set(event.contentIndex, true)
      yield * slices('reasoning', event.delta)
      if (event.delta === '') yield * quiet(alive, event)
    } else if (event.type === 'toolcall_delta') {
      yield * quiet(alive, event)
    } else if (event.type === 'thinking_end' && event.contentIndex !== undefined) {
      const withheld = thinking.get(event.contentIndex) === false && (event.partial?.content?.[event.contentIndex]?.redacted === true || (event.content ?? '').trim() === '')
      thinking.delete(event.contentIndex)
      if (withheld) yield { type: 'reasoning', text: '' }
    } else if (event.type === 'toolcall_end' && event.toolCall !== undefined) {
      const item = callItem(event.toolCall)
      if (item === undefined) tooLong = true
      else {
        calls += 1
        yield item
      }
    } else if (event.type === 'done' && event.message !== undefined) {
      const usage = usageOf(event.message.usage)
      yield { type: 'usage', usage }
      const stop = STOPS[event.message.stopReason] ?? 'end'
      if (tooLong) return { stopReason: 'length', usage }
      return { stopReason: stop === 'tool' && calls === 0 ? 'end' : stop, usage }
    } else if (event.type === 'error' && event.error !== undefined) {
      const usage = usageOf(event.error.usage)
      if (signal.aborted || event.reason === 'aborted') return { stopReason: 'cancelled', usage }
      const said = event.error.errorMessage ?? 'the stream failed'
      if (REFUSAL.test(said)) return { stopReason: 'refused', usage }
      throw new PiStreamFailure(said, usage, event.overflow === true)
    }
  }
  if (signal.aborted) return { stopReason: 'cancelled', usage: { inputTokens: 0, outputTokens: 0 } }
  throw new PiStreamFailure('Stream ended without finish_reason', { inputTokens: 0, outputTokens: 0 })
}
