// What one request of a task carries. The loop keeps the whole transcript of a task, and a long task would outgrow what a request may hold and what the model's
// window takes, so every step is asked with the transcript made to fit: the pictures of earlier steps go first, then what the model can ask for again is cleared,
// oldest first, and only then is anything left out. A cut is made in a block and then kept, so what a provider has cached and the Claude Code session last across
// steps. Pure: the loop hands it the transcript, and the transcript the loop keeps is never changed.
import type { AssistantMessage, Message, ToolResultMessage } from '@earendil-works/pi-ai'
import { MAX_INPUT_MESSAGES, pictureBytes, requestBytes } from './request.js'

/**
 * The bytes one request of a task may carry, instructions, tool definitions and transcript together (provisional: a recorded site build settles it). About
 * 100,000 tokens: half of the 200,000-token window the model code is read against and under half of the one MiB a `respond` call may carry, so the structure
 * around the words and the answer fit beside it.
 */
export const MAX_CONTEXT_BYTES = 400 * 1024

/**
 * The bytes one request may carry with its pictures counted, as the base64 text each is held as (provisional). Under the one MiB a `respond` call may carry, so the
 * structure around the bytes fits beside them. The words stay bound by `MAX_CONTEXT_BYTES` however many pictures there are: a picture is a few thousand tokens of
 * the window, but most of the bytes of a request.
 */
export const MAX_REQUEST_BYTES = 960 * 1024

/**
 * What a request that has outgrown the bound is cut to, as a share of the room that the messages never cut leave. Cutting below the bound, not just under it, is
 * what lets the next requests, which only add messages, keep the cut where it is until they have used the room again.
 */
export const LOW_WATER = 0.6

/** What an old result is replaced by: the model may call the tool again. */
export const CLEARED_RESULT = 'This result was cleared to keep the request small. Call the tool again to read it.'

/** What stands in an old result for its picture, which a later look would show again and which is out of date once the files change. */
export const CLEARED_PICTURE = 'The picture of this result was cleared to keep the request small. Call the tool again to see it.'

/** A text argument of an old call is cleared only when it is longer than this, so the path and the short words stay. */
const MIN_CLEARED_ARGUMENT_BYTES = 512

const encoder = new TextEncoder()
const bytesOf = (text: string): number => encoder.encode(text).length

/** What a message adds to a request: all of it, and the part of it that is pictures. */
interface Size {
  readonly bytes: number
  readonly pictures: number
}

/** The size of each message as the request carries it, kept so a step does not measure every old result again; one table for a model that reads pictures and one for a model that does not. */
const sizes = [new WeakMap<Message, Size>(), new WeakMap<Message, Size>()] as const
function sizeOf (message: Message, images: boolean): Size {
  const table = sizes[images ? 1 : 0]
  let size = table.get(message)
  if (size === undefined) {
    size = { bytes: requestBytes(message, images), pictures: pictureBytes(message, images) }
    table.set(message, size)
  }
  return size
}

const clearedResult = (message: ToolResultMessage): ToolResultMessage => ({ ...message, content: [{ type: 'text', text: CLEARED_RESULT }] })

/** The result with its pictures replaced by one line, and its words kept: what the picture showed is in the words of the report, and a new look shows the page as it is. */
const withoutPictures = (message: ToolResultMessage): ToolResultMessage => ({ ...message, content: [...message.content.filter((part) => part.type !== 'image'), { type: 'text', text: CLEARED_PICTURE }] })

/** The call with each long text argument replaced by a note of its size: a file the model wrote stays in the workspace, and can be read again. */
function clearedCalls (message: AssistantMessage): AssistantMessage {
  let changed = false
  const content = message.content.map((block) => {
    if (block.type !== 'toolCall') return block
    const kept = Object.entries(block.arguments).map(([key, value]) => {
      if (typeof value !== 'string' || bytesOf(value) <= MIN_CLEARED_ARGUMENT_BYTES) return [key, value]
      changed = true
      return [key, `[${String(bytesOf(value))} bytes cleared to keep the request small]`]
    })
    return { ...block, arguments: Object.fromEntries(kept) }
  })
  return changed ? { ...message, content } : message
}

/**
 * `messages`, the transcript of a task, made to fit one request: the words within `MAX_CONTEXT_BYTES`, the whole with its pictures within `MAX_REQUEST_BYTES`, and
 * the messages within `MAX_INPUT_MESSAGES`. `history` is how many messages of the conversation come before the one that starts the task. `images` is whether the
 * model reads pictures: when it does not, a picture is no part of the request and counts nothing. Nothing is touched while it fits. Past that, in turn and oldest
 * first: the pictures of earlier steps are replaced by `CLEARED_PICTURE`; the results of earlier steps are replaced by `CLEARED_RESULT`; the long arguments of the
 * calls of earlier steps are cleared; the messages of the conversation before the task are left out, keeping the person's words first; whole earlier steps are
 * left out, each call with its result. The system message, the message that starts the task, the person's words added to it and the newest step with its results
 * (its pictures too) are never touched, so a transcript that is still too big after all of this is that much (the newest step at its largest, eight results at their
 * bound, leaves room for them). The result is a valid transcript: every result follows its call.
 *
 * The cut is stable: the transcript is replayed one request at a time, and a request over a bound is cut down to `LOW_WATER` of the room the untouched messages
 * leave, so the request of the next step is this one with the new messages after it until the bytes added have used that room again. Every picture of an earlier
 * step goes at the first cut, because the model can look again and a look is what shows the files as they are now; a picture is never cleared at any other time, since
 * a change to an earlier message makes the Claude Code route start its session again.
 */
export function boundContext (messages: readonly Message[], history: number, images = false): Message[] {
  const known = messages.map((message) => sizeOf(message, images).bytes)
  const pictured = messages.map((message) => sizeOf(message, images).pictures)
  const start = messages.findIndex((message) => message.role !== 'system')
  const total = known.reduce((sum, size) => sum + size, 0)
  const words = total - pictured.reduce((sum, size) => sum + size, 0)
  if (start < 0 || (words <= MAX_CONTEXT_BYTES && total <= MAX_REQUEST_BYTES && messages.filter((message) => message.role !== 'system').length <= MAX_INPUT_MESSAGES)) return [...messages]

  const held: Array<Message | null> = [...messages]
  /** The message that starts the task; the earlier steps lie after it and before the newest step, the last message of the model. */
  const prompt = Math.min(messages.length, start + history)
  let bytes = 0
  let pictures = 0
  let count = 0
  /** How many messages the replay has reached, and how far each kind of cut has gone: a cut only moves forward. */
  let added = 0
  let shots = prompt + 1
  let results = prompt + 1
  let calls = prompt + 1
  let earlier = start
  let left = false
  let steps = prompt + 1

  const replace = (at: number, message: Message): void => {
    const size = sizeOf(message, images)
    bytes += size.bytes - (known[at] ?? 0)
    pictures += size.pictures - (pictured[at] ?? 0)
    known[at] = size.bytes
    pictured[at] = size.pictures
    held[at] = message
  }
  const drop = (at: number): void => {
    if (held[at] === null) return
    bytes -= known[at] ?? 0
    pictures -= pictured[at] ?? 0
    count -= 1
    held[at] = null
  }

  /**
   * What a request is cut to: `LOW_WATER` of the room that the messages never cut (the system message, the first of the task, the person's words, the newest step)
   * leave, for the words, for the whole, and for the count.
   */
  function lowWater (newest: number, point: number): { readonly words: number, readonly whole: number, readonly count: number } {
    let fixedBytes = 0
    let fixedPictures = 0
    let fixedCount = 0
    for (let at = 0; at < point; at += 1) {
      const message = held[at]
      if (message === null || message === undefined) continue
      if (message.role !== 'system' && at !== prompt && !(at > prompt && (newest < 0 || at >= newest || message.role === 'user'))) continue
      fixedBytes += known[at] ?? 0
      fixedPictures += pictured[at] ?? 0
      if (message.role !== 'system') fixedCount += 1
    }
    const fixedWords = fixedBytes - fixedPictures
    return {
      words: fixedWords + Math.floor(Math.max(0, MAX_CONTEXT_BYTES - fixedWords) * LOW_WATER),
      whole: fixedBytes + Math.floor(Math.max(0, MAX_REQUEST_BYTES - fixedBytes) * LOW_WATER),
      count: fixedCount + Math.floor(Math.max(0, MAX_INPUT_MESSAGES - fixedCount) * LOW_WATER)
    }
  }

  /** The request ending at `point` is over: cut it to the low-water mark. `newest` is the message of the model that begins the newest step before it, or -1. */
  function cut (newest: number, point: number): void {
    const low = lowWater(newest, point)
    const tooBig = (): boolean => bytes - pictures > low.words || bytes > low.whole
    const over = (): boolean => tooBig() || count > low.count

    for (; shots < newest; shots += 1) {
      const message = held[shots]
      if (message?.role === 'toolResult' && (pictured[shots] ?? 0) > 0) replace(shots, withoutPictures(message))
    }
    for (; results < newest && tooBig(); results += 1) {
      const message = held[results]
      // A result shorter than the note that replaces it stays.
      if (message?.role !== 'toolResult') continue
      const cleared = clearedResult(message)
      if (sizeOf(cleared, images).bytes < (known[results] ?? 0)) replace(results, cleared)
    }
    for (; calls < newest && tooBig(); calls += 1) {
      const message = held[calls]
      if (message?.role === 'assistant') replace(calls, clearedCalls(message))
    }

    for (; earlier < prompt && over(); earlier += 1) {
      drop(earlier)
      left = true
    }
    // What is kept of the conversation begins with the person's words, as a conversation does.
    for (let at = start; left && at < prompt; at += 1) {
      const message = held[at]
      if (message === null) continue
      if (message?.role !== 'assistant') break
      drop(at)
    }

    for (; steps < newest && over(); steps += 1) {
      const message = held[steps]
      if (message?.role !== 'assistant') continue
      const asked = new Set(message.content.flatMap((block) => block.type === 'toolCall' ? [block.id] : []))
      drop(steps)
      // A step's results end where the model speaks again: a later step may use the same ids.
      for (let next = steps + 1; next < newest && held[next]?.role !== 'assistant'; next += 1) {
        const result = held[next]
        if (result?.role === 'toolResult' && asked.has(result.toolCallId)) drop(next)
      }
    }
  }

  // The request of each step ends where the model's next message begins, and the last one is the request being made.
  let newest = -1
  for (const point of [...messages.flatMap((message, at) => message.role === 'assistant' && at > prompt ? [at] : []), messages.length]) {
    for (; added < point; added += 1) {
      bytes += known[added] ?? 0
      pictures += pictured[added] ?? 0
      if (messages[added]?.role !== 'system') count += 1
    }
    if (bytes - pictures > MAX_CONTEXT_BYTES || bytes > MAX_REQUEST_BYTES || count > MAX_INPUT_MESSAGES) cut(newest, point)
    newest = point
  }
  return held.filter((message): message is Message => message !== null)
}
