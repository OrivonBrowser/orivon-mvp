// What one request of a task carries. The loop keeps the whole transcript of a task, and a long task would outgrow what a request may hold and what the model's
// window takes, so every step is asked with the transcript made to fit: what the model can ask for again is cleared first, oldest first, and only then is anything
// left out. Pure: the loop hands it the transcript, and the transcript the loop keeps is never changed.
import type { AssistantMessage, Message, ToolResultMessage } from '@earendil-works/pi-ai'
import { MAX_INPUT_MESSAGES, requestBytes } from './request.js'

/**
 * The bytes one request of a task may carry, instructions, tool definitions and transcript together (provisional: a recorded site build settles it). About
 * 100,000 tokens: half of the 200,000-token window the model code is read against and under half of the one MiB a `respond` call may carry, so the structure
 * around the words and the answer fit beside it.
 */
export const MAX_CONTEXT_BYTES = 400 * 1024

/** What an old result is replaced by: the model may call the tool again. */
export const CLEARED_RESULT = 'This result was cleared to keep the request small. Call the tool again to read it.'

/** A text argument of an old call is cleared only when it is longer than this, so the path and the short words stay. */
const MIN_CLEARED_ARGUMENT_BYTES = 512

const encoder = new TextEncoder()
const bytesOf = (text: string): number => encoder.encode(text).length

/** The size of each message as the request carries it, kept so a step does not measure every old result again. */
const sizes = new WeakMap<Message, number>()
function sizeOf (message: Message): number {
  let size = sizes.get(message)
  if (size === undefined) {
    size = requestBytes(message)
    sizes.set(message, size)
  }
  return size
}

const clearedResult = (message: ToolResultMessage): ToolResultMessage => ({ ...message, content: [{ type: 'text', text: CLEARED_RESULT }] })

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
 * `messages`, the transcript of a task, made to fit one request: within `MAX_CONTEXT_BYTES` and `MAX_INPUT_MESSAGES`. `history` is how many messages of the
 * conversation come before the one that starts the task. Nothing is touched while it fits. Past that, in turn and oldest first: the results of earlier steps
 * are replaced by `CLEARED_RESULT`; the long arguments of the calls of earlier steps are cleared; the messages of the conversation before the task are left out,
 * keeping the person's words first; whole earlier steps are left out, each call with its result. The system message, the message that starts the task, the
 * person's words added to it and the newest step with its results are never touched, so a transcript that is still too big after all of this is that much
 * (the newest step at its largest, eight results at their bound, leaves room for them). The result is a valid transcript: every result follows its call.
 */
export function boundContext (messages: readonly Message[], history: number): Message[] {
  const held: Array<Message | null> = [...messages]
  const known = messages.map(sizeOf)
  let bytes = known.reduce((sum, size) => sum + size, 0)
  let count = messages.filter((message) => message.role !== 'system').length
  const tooBig = (): boolean => bytes > MAX_CONTEXT_BYTES
  const over = (): boolean => tooBig() || count > MAX_INPUT_MESSAGES
  if (!over()) return [...messages]

  const replace = (at: number, message: Message): void => {
    const size = sizeOf(message)
    bytes += size - (known[at] ?? 0)
    known[at] = size
    held[at] = message
  }
  const drop = (at: number): void => {
    if (held[at] === null) return
    bytes -= known[at] ?? 0
    count -= 1
    held[at] = null
  }

  const start = messages.findIndex((message) => message.role !== 'system')
  if (start < 0) return [...messages]
  /** The message that starts the task; the earlier steps lie after it and before the newest step, the last message of the model. */
  const prompt = Math.min(messages.length, start + history)
  const last = messages.findLastIndex((message, at) => message.role === 'assistant' && at > prompt)
  const newest = last < 0 ? messages.length : last

  for (let at = prompt + 1; at < newest && tooBig(); at += 1) {
    const message = held[at]
    // A result shorter than the note that replaces it stays.
    if (message?.role !== 'toolResult') continue
    const cleared = clearedResult(message)
    if (sizeOf(cleared) < (known[at] ?? 0)) replace(at, cleared)
  }
  for (let at = prompt + 1; at < newest && tooBig(); at += 1) {
    const message = held[at]
    if (message?.role === 'assistant') replace(at, clearedCalls(message))
  }

  let left = false
  for (let at = start; at < prompt && over(); at += 1) {
    drop(at)
    left = true
  }
  // What is kept of the conversation begins with the person's words, as a conversation does.
  for (let at = start; left && at < prompt; at += 1) {
    const message = held[at]
    if (message === null) continue
    if (message?.role !== 'assistant') break
    drop(at)
  }

  for (let at = prompt + 1; at < newest && over(); at += 1) {
    const message = held[at]
    if (message?.role !== 'assistant') continue
    const asked = new Set(message.content.flatMap((block) => block.type === 'toolCall' ? [block.id] : []))
    drop(at)
    for (let next = at + 1; next < newest; next += 1) {
      const result = held[next]
      if (result?.role === 'toolResult' && asked.has(result.toolCallId)) drop(next)
    }
  }
  return held.filter((message): message is Message => message !== null)
}
