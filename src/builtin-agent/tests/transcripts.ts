// Transcripts for the tests of the context a request carries: the messages the loop keeps, built to a size, and the check that one is still a valid transcript.
import type { AssistantMessage, Message } from '@earendil-works/pi-ai'
import { MAX_CONTEXT_MESSAGES, instructionsFor } from '../answer.js'
import { MAX_MESSAGE_CHARS } from '../bounds.js'
import { MAX_CALLS_PER_STEP } from '../budget.js'
import { LONG_TASK_STEPS } from './records.js'
import { MAX_RESULT_BYTES } from '../untrusted.js'

export const system = (extra = 0): Message => ({ role: 'system', content: `${instructionsFor({ planned: true, notAllowed: [], off: [] })}${'.'.repeat(extra)}`, timestamp: 0 })
export const user = (text: string): Message => ({ role: 'user', content: text, timestamp: 1 })
export const earlierAnswer = (text: string): AssistantMessage => ({
  role: 'assistant', content: [{ type: 'text', text }], api: 'orivon-llm', provider: 'orivon', model: 'LLM_0_1', stopReason: 'stop', timestamp: 1,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
})
/** A step of the model that asks for one call to `name` for each id. */
export const asking = (ids: readonly string[], name = 'read_file', args: Record<string, string> = { path: 'site/index.html' }, text = ''): AssistantMessage => ({
  ...earlierAnswer(text),
  content: [...text === '' ? [] : [{ type: 'text' as const, text }], ...ids.map((id) => ({ type: 'toolCall' as const, id, name, arguments: args }))],
  stopReason: 'toolUse'
})
export const answered = (id: string, text: string, name = 'read_file'): Message => ({ role: 'toolResult', toolCallId: id, toolName: name, content: [{ type: 'text', text }], isError: false, timestamp: 3 })

/** The result of a call that looked at a site: its report and a picture of `bytes` bytes, which is a third more as the base64 text the transcript holds it as. */
export const looked = (id: string, text: string, bytes: number, name = 'check_site'): Message => ({
  role: 'toolResult', toolCallId: id, toolName: name, isError: false, timestamp: 3,
  content: [{ type: 'text', text }, { type: 'image', data: Buffer.alloc(bytes, 7).toString('base64'), mimeType: 'image/jpeg' }]
})

/** One step of one call to `check_site` whose result carries a picture of `bytes` bytes, numbered `step`. */
export const checkOf = (step: number, bytes: number): Message[] => [asking([`k${String(step)}`], 'check_site', {}), looked(`k${String(step)}`, `${String(step)} Looked at site/dist running. The page loaded.`, bytes)]

/** The text of a result, or '' for a message that is not one. */
export const resultText = (message: Message | undefined): string => message?.role === 'toolResult' ? message.content.map((part) => part.type === 'text' ? part.text : '').join('') : ''

/** Why `messages` is not a valid transcript, or null: every call has exactly one result after it before the model speaks again, and every result has its call. */
export function problemWith (messages: readonly Message[]): string | null {
  const open = new Set<string>()
  const seen = new Set<string>()
  for (const message of messages) {
    if (message.role === 'assistant') {
      if (open.size > 0) return `a call has no result: ${[...open].join(', ')}`
      for (const block of message.content) if (block.type === 'toolCall') { open.add(block.id); seen.add(block.id) }
    } else if (message.role === 'toolResult') {
      if (!open.delete(message.toolCallId)) return `a result without its call: ${message.toolCallId}`
    }
  }
  return open.size > 0 ? `a call has no result: ${[...open].join(', ')}` : null
}

/** One step of `calls` calls whose results are `size` bytes each, numbered `step`. */
export function stepOf (step: number, calls: number, size: number): Message[] {
  const ids = Array.from({ length: calls }, (_, call) => `s${String(step)}c${String(call)}`)
  return [asking(ids), ...ids.map((id, call) => answered(id, `${String(step)}.${String(call)} ${'r'.repeat(size)}`))]
}

/**
 * The largest transcript a task can hold: the longest conversation before it, the longest message of the person starting it, then every step the limit allows, each
 * with as many calls as a step may make and every result at its bound. `person` is the message that starts the task.
 */
export function worstCase (): { readonly messages: Message[], readonly history: number, readonly person: Message } {
  const earlier = Array.from({ length: MAX_CONTEXT_MESSAGES - 1 }, (_, index) => index % 2 === 0 ? user(`${String(index)} ${'h'.repeat(1200)}`) : earlierAnswer(`${String(index)} ${'a'.repeat(1200)}`))
  const person = user('p'.repeat(MAX_MESSAGE_CHARS))
  const steps = Array.from({ length: LONG_TASK_STEPS - 1 }, (_, step) => stepOf(step, MAX_CALLS_PER_STEP, MAX_RESULT_BYTES)).flat()
  return { messages: [system(), ...earlier, person, ...steps, ...stepOf(LONG_TASK_STEPS - 1, MAX_CALLS_PER_STEP, MAX_RESULT_BYTES)], history: earlier.length, person }
}

/** A transcript a little over the bound, of fourteen steps of one call each at the bound of a result: only the oldest results need to go. */
export function justOver (): Message[] {
  return [system(), user('start'), ...Array.from({ length: 14 }, (_, step) => stepOf(step, 1, MAX_RESULT_BYTES)).flat()]
}
