// Reads one answer of a session as the items of `LLM_0_1`: the program's streamed text becomes text and reasoning items (a thinking block it streams with
// no word in it, as it does when it does not print the model's thinking, becomes one reasoning item with no text), and the first tool call
// it makes of this package's tools (with the others it makes in the same breath) becomes tool-call items and ends the answer with the stop `tool`,
// the program left waiting. The next call of the conversation answers the waiting calls and reads the rest. A failure is thrown as the kind it is. While the
// program thinks with no word shared, writes a tool call's input, or waits to retry a request of its own, nothing it prints is an item: a usage item goes out now and then in that quiet instead.
import { failureError } from '../../../standards/llm/failure-words.js'
import { createKeepAlive, keepingAlive } from '../../../standards/llm/keep-alive.js'
import type { KeepAlive, KeepOptions } from '../../../standards/llm/keep-alive.js'
import type { ModelFinal, ModelItem, StopReason } from '../../../standards/llm/model-types.js'
import { utf8 } from '../../../standards/llm/bytes.js'
import { apiRetry, assistantMessage, claudeFailureKind, cliResult, finalUsage, progressWithoutItem, startedMessage, startupProblem, streamedBlock, streamedBytes, streamedText, withheldTokens } from './cli-events.js'
import type { RetryError } from './cli-events.js'
import type { ClaudeSession } from './session.js'
import { MAX_CALL_ARGUMENTS, MAX_ID, MAX_ITEM_TEXT, START_TIMEOUT_MS, TOOL_BATCH_MS } from './limits.js'
import type { ToolCall } from './wire.js'
import { MessageTally, usageOfResult } from './message-tally.js'

/** What reading an answer takes of a session: its queue, what it was started to be and the calls it waits on. */
export type SegmentSession = Pick<ClaudeSession, 'started' | 'expectedTools' | 'version' | 'queue' | 'pending' | 'errors' | 'onStartRefused'>

function* slices (type: 'text' | 'reasoning', text: string): Generator<ModelItem> {
  for (let at = 0; at < text.length; at += MAX_ITEM_TEXT) yield { type, text: text.slice(at, at + MAX_ITEM_TEXT) }
}

/** The bytes of the name and the arguments of a call. */
const callBytes = (call: ToolCall): number => utf8(call.name).length + utf8(JSON.stringify(call.arguments ?? {})).length

function callItem (call: ToolCall): ModelItem | undefined {
  const text = JSON.stringify(call.arguments ?? {})
  return text.length > MAX_CALL_ARGUMENTS ? undefined : { type: 'toolCall', id: call.id.slice(0, MAX_ID), name: call.name.slice(0, MAX_ID), arguments: text }
}

/** What a read is given to measure the quiet (`KeepOptions`) and to say what the program reports of its own retries. */
export interface SegmentOptions extends KeepOptions {
  /** Told for each retry of a request the program reports, with the word for why. */
  readonly onRetry?: (error: RetryError) => void
}

/** The end of an answer, and whether the read cut it short at the output cap, which leaves the program in the middle of a message. */
export type SegmentFinal = ModelFinal & { readonly cut?: true }

/**
 * The items of the next answer of `session`, then its end. `signal` ends the read (a cancelled call); the caller then ends the session, since a
 * program cut off in the middle of an answer cannot be resumed. The program takes no cap on its output, so once the answer reaches `outputCap` tokens
 * the read ends it with the stop `length` and `cut`, and the caller ends the session. What a message has written is known at its end; until then the cut
 * is decided by the bytes streamed (`STREAM_BYTES_PER_TOKEN` to a token) and the tokens of thinking the program says it did with no words, while the usage reported, of a cut answer and of one that stops for a tool call
 * before its message ends, counts those bytes one for one, an upper bound on the tokens (`message-tally.ts`). The usage items sent for the quiet count what is
 * sure instead (`MessageTally.known`), so none is above the count the answer ends with.
 */
export function readSegment (session: SegmentSession, signal: AbortSignal, outputCap: number, options: SegmentOptions = {}): AsyncGenerator<ModelItem, SegmentFinal> {
  const alive = createKeepAlive(options)
  return keepingAlive(readItems(session, signal, outputCap, alive, options.onRetry), alive)
}

async function * readItems (session: SegmentSession, signal: AbortSignal, outputCap: number, alive: KeepAlive, onRetry: SegmentOptions['onRetry']): AsyncGenerator<ModelItem, SegmentFinal> {
  const tally = new MessageTally()
  const streamed = new Set<string>()
  const toolUses = new Set<string>()
  const calls: ToolCall[] = []
  /** The thinking blocks of the message being read that are open, by their place in it, each with whether any of its words has streamed. */
  const thinking = new Map<number, boolean>()
  let message = ''
  let firstCallAt = 0

  const cutAnswer = function * (): Generator<ModelItem, SegmentFinal> {
    const usage = tally.total()
    yield { type: 'usage', usage }
    return { stopReason: 'length', usage, cut: true }
  }

  const fail = (said: string, status?: number, apiError?: string): never => { throw failureError(claudeFailureKind({ said, errors: session.errors, status, apiError })) }

  for (;;) {
    const wait = !session.started ? START_TIMEOUT_MS : calls.length > 0 ? Math.max(1, firstCallAt + TOOL_BATCH_MS - Date.now()) : undefined
    const next = await session.queue.next(wait, signal)
    if (next === 'aborted') return { stopReason: 'cancelled', usage: tally.total(message) }
    if (next === 'timeout') {
      if (calls.length === 0) throw failureError(claudeFailureKind({ timedOut: true }))
    } else if (next.kind === 'exit') {
      return fail('')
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
          if (problem !== undefined) {
            session.onStartRefused?.(problem)
            throw failureError('rejected')
          }
          session.started = true
        }
        continue
      }
      const retrying = apiRetry(event)
      if (retrying !== undefined) {
        onRetry?.(retrying.error)
        const kept = alive.due(tally.known())
        if (kept !== undefined) yield kept
        continue
      }
      const begun = startedMessage(event)
      if (begun !== undefined) {
        message = begun.id
        thinking.clear()
        tally.snapshot(message, begun.usage)
        continue
      }
      const counted = finalUsage(event)
      if (counted !== undefined) {
        if (message !== '') tally.end(message, counted)
        continue
      }
      const block = streamedBlock(event)
      if (block !== undefined) {
        // A model whose thinking the program does not print still opens a thinking block and closes it with no word in it: that is one empty reasoning item, at the block's place.
        if (block.edge === 'start') { if (block.kind === 'thinking' || block.kind === 'redacted_thinking') thinking.set(block.index, false) }
        else {
          const withheld = thinking.get(block.index) === false
          thinking.delete(block.index)
          if (withheld) yield { type: 'reasoning', text: '' }
        }
      }
      const thought = withheldTokens(event)
      if (thought > 0) {
        tally.think(message, thought)
        if (tally.estimate() >= outputCap) return yield * cutAnswer()
      }
      if (progressWithoutItem(event)) {
        const kept = alive.due(tally.known())
        if (kept !== undefined) yield kept
      }
      const bytes = streamedBytes(event)
      if (bytes > 0) {
        tally.stream(message, bytes)
        const text = streamedText(event)
        if (text !== undefined) {
          streamed.add(message)
          if (text.kind === 'reasoning' && thinking.has(text.index)) thinking.set(text.index, true)
          yield * slices(text.kind, text.text)
        }
        if (tally.estimate() >= outputCap) return yield * cutAnswer()
        continue
      }
      const finished = assistantMessage(event)
      if (finished !== undefined) {
        tally.snapshot(finished.id, finished.usage)
        tally.print(finished.id, finished.bytes)
        for (const id of finished.toolUses) toolUses.add(id)
        if (!streamed.has(finished.id)) for (const block of finished.texts) yield * slices('text', block)
        if (tally.estimate() >= outputCap) return yield * cutAnswer()
        continue
      }
      const result = cliResult(event)
      if (result !== undefined) {
        if (result.failed) return fail(result.said, result.status, result.apiError)
        const usage = tally.size > 0 ? tally.total(message) : usageOfResult(result.usage)
        yield { type: 'usage', usage }
        const stop: StopReason = result.stop
        return { stopReason: stop, usage }
      }
    }
    const everyCallIn = toolUses.size > 0 && [...toolUses].every((id) => calls.some((call) => call.id === id))
    if (calls.length > 0 && (everyCallIn || next === 'timeout')) {
      const items = calls.map(callItem)
      const usage = tally.total(message, calls.reduce((sum, call) => sum + callBytes(call), 0))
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
