// Reads one answer of a session as the items of `LLM_0_1`: the program's streamed text becomes text and reasoning items, and the first tool call
// it makes through the bridge (with the others it makes in the same breath) becomes tool-call items and ends the answer with the stop `tool`,
// the program left waiting. The next call of the conversation answers the waiting calls and reads the rest. A failure is thrown as the kind it is.
import { failureError } from '../model-providers/failure-kinds.js'
import type { ModelFinal, ModelItem, ModelUsage, StopReason } from '../model-providers/model-types.js'
import { MAX_CALL_ARGUMENTS, MAX_ID, MAX_ITEM_TEXT } from '../model-providers/stream-mapping.js'
import { assistantMessage, claudeFailureKind, cliResult, finalUsage, laterUsage, startedMessage, startupProblem, streamedText } from './cli-events.js'
import type { MessageUsage } from './cli-events.js'
import type { ClaudeSession } from './claude-session.js'
import { START_TIMEOUT_MS, STREAM_BYTES_PER_TOKEN, TOOL_BATCH_MS } from './limits.js'
import type { BridgeCall } from './mcp-bridge.js'

/** What reading an answer takes of a session: its queue, what it was started to be and the calls it waits on. */
export type SegmentSession = Pick<ClaudeSession, 'started' | 'expectedTools' | 'version' | 'queue' | 'pending' | 'errors'>

const whole = (count: number): number => Math.min(1_000_000_000, Math.max(0, Math.round(count)))

function totalOf (messages: ReadonlyMap<string, MessageUsage>): ModelUsage {
  let input = 0
  let output = 0
  let cached = 0
  for (const usage of messages.values()) {
    input += usage.input
    output += usage.output
    cached += usage.cached
  }
  return { inputTokens: whole(input), outputTokens: whole(output), ...(cached > 0 ? { cachedInputTokens: whole(cached) } : {}) }
}

function* slices (type: 'text' | 'reasoning', text: string): Generator<ModelItem> {
  for (let at = 0; at < text.length; at += MAX_ITEM_TEXT) yield { type, text: text.slice(at, at + MAX_ITEM_TEXT) }
}

function callItem (call: BridgeCall): ModelItem | undefined {
  const text = JSON.stringify(call.arguments ?? {})
  return text.length > MAX_CALL_ARGUMENTS ? undefined : { type: 'toolCall', id: call.id.slice(0, MAX_ID), name: call.name.slice(0, MAX_ID), arguments: text }
}

/** The end of an answer, and whether the read cut it short at the output cap, which leaves the program in the middle of a message. */
export type SegmentFinal = ModelFinal & { readonly cut?: true }

/**
 * The items of the next answer of `session`, then its end. `signal` ends the read (a cancelled call); the caller then ends the session, since a
 * program cut off in the middle of an answer cannot be resumed. The program takes no cap on its output, so once the answer reaches `outputCap` tokens
 * the read ends it with the stop `length` and `cut`, and the caller ends the session. What a message has written is known at its end; until then it is
 * counted by the bytes streamed (`STREAM_BYTES_PER_TOKEN`), and the usage of a cut answer holds that count with the input the program read.
 */
export async function * readSegment (session: SegmentSession, signal: AbortSignal, outputCap: number): AsyncGenerator<ModelItem, SegmentFinal> {
  const usageOf = new Map<string, MessageUsage>()
  const ended = new Set<string>()
  let streamedBytes = 0
  const streamed = new Set<string>()
  const toolUses = new Set<string>()
  const calls: BridgeCall[] = []
  let message = ''
  let firstCallAt = 0

  const written = (): number => {
    let tokens = Math.ceil(streamedBytes / STREAM_BYTES_PER_TOKEN)
    for (const id of ended) tokens += usageOf.get(id)?.output ?? 0
    return tokens
  }
  /** The text as items; true when the answer has reached its cap by them. */
  const give = function * (type: 'text' | 'reasoning', text: string): Generator<ModelItem, boolean> {
    yield * slices(type, text)
    streamedBytes += Buffer.byteLength(text)
    return written() >= outputCap
  }
  const cutAnswer = function * (): Generator<ModelItem, SegmentFinal> {
    const total = totalOf(usageOf)
    const usage = { ...total, outputTokens: Math.max(total.outputTokens, whole(written())) }
    yield { type: 'usage', usage }
    return { stopReason: 'length', usage, cut: true }
  }

  const fail = (said: string, status?: number): never => { throw failureError(claudeFailureKind({ said, errors: session.errors, status })) }

  for (;;) {
    const wait = !session.started ? START_TIMEOUT_MS : calls.length > 0 ? Math.max(1, firstCallAt + TOOL_BATCH_MS - Date.now()) : undefined
    const next = await session.queue.next(wait, signal)
    if (next === 'aborted') return { stopReason: 'cancelled', usage: totalOf(usageOf) }
    if (next === 'timeout') {
      if (calls.length === 0) throw failureError(claudeFailureKind({ timedOut: true }))
    } else if (next.kind === 'exit' || next.kind === 'oversize') {
      return fail(next.kind === 'exit' ? '' : 'the program printed a line that is too long')
    } else if (next.kind === 'call') {
      if (calls.length === 0) firstCallAt = Date.now()
      calls.push(next.call)
    } else if (next.kind === 'abandoned') {
      session.pending.delete(next.call.id)
    } else {
      const event = next.event
      if (event['type'] === 'system' && event['subtype'] === 'init') {
        if (!session.started) {
          const problem = startupProblem(event, session.expectedTools, session.version)
          if (problem !== undefined) throw failureError('rejected')
          session.started = true
        }
        continue
      }
      const begun = startedMessage(event)
      if (begun !== undefined) {
        message = begun.id
        streamedBytes = 0
        usageOf.set(message, laterUsage(usageOf.get(message), begun.usage))
        continue
      }
      const counted = finalUsage(event)
      if (counted !== undefined) {
        if (message !== '') {
          usageOf.set(message, laterUsage(usageOf.get(message), counted))
          ended.add(message)
          streamedBytes = 0
        }
        continue
      }
      const text = streamedText(event)
      if (text !== undefined) {
        streamed.add(message)
        if (yield * give(text.kind, text.text)) return yield * cutAnswer()
        continue
      }
      const finished = assistantMessage(event)
      if (finished !== undefined) {
        usageOf.set(finished.id, laterUsage(usageOf.get(finished.id), finished.usage))
        for (const id of finished.toolUses) toolUses.add(id)
        if (!streamed.has(finished.id)) for (const block of finished.texts) if (yield * give('text', block)) return yield * cutAnswer()
        continue
      }
      const result = cliResult(event)
      if (result !== undefined) {
        if (result.failed) return fail(result.said, result.status)
        const usage = usageOf.size > 0 ? totalOf(usageOf) : totalOf(new Map([['result', result.usage]]))
        yield { type: 'usage', usage }
        const stop: StopReason = result.stop
        return { stopReason: stop, usage }
      }
    }
    const everyCallIn = toolUses.size > 0 && [...toolUses].every((id) => calls.some((call) => call.id === id))
    if (calls.length > 0 && (everyCallIn || next === 'timeout')) {
      const items = calls.map(callItem)
      const usage = totalOf(usageOf)
      if (items.some((item) => item === undefined)) {
        for (const call of calls) call.answer({ text: 'the call was too large to carry', isError: true })
        return { stopReason: 'length', usage }
      }
      for (const call of calls) session.pending.set(call.id.slice(0, MAX_ID), call)
      yield * items as ModelItem[]
      yield { type: 'usage', usage }
      return { stopReason: 'tool', usage }
    }
  }
}
