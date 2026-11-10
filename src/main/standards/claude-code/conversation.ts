// What the program is told, from the whole conversation `LLM_0_1` carries on every call. The program keeps a conversation of its own, so each
// message is given a signature: a later call that holds the same messages as the session already has adds only what is new, and any other call
// starts the session again from a transcript.
import { createHash } from 'node:crypto'
import type { ModelItem, ModelMessage, ModelTool } from '../model-providers/model-types.js'

const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24)

const textOf = (message: ModelMessage): string => message.parts.map((part) => part.text ?? '').join('\n')

/** A signature for each message. What the model said is known by the tool calls in it alone: the caller may keep or drop the rest. */
export function signaturesOf (input: readonly ModelMessage[]): string[] {
  return input.map((message) => {
    if (message.role === 'assistant') return `assistant:${hash(message.parts.filter((part) => part.type === 'toolCall').map((part) => part.id))}`
    return `${message.role}:${hash([message.toolCallId ?? '', textOf(message)])}`
  })
}

/** The signature of the answer a session streamed, so the next call's copy of it matches. */
export function answerSignature (items: readonly ModelItem[]): string {
  return `assistant:${hash(items.filter((item) => item.type === 'toolCall').map((item) => item.id))}`
}

/** Whether `kept` (what a session holds) is the start of `signatures` (what a call carries). */
export function startsWith (signatures: readonly string[], kept: readonly string[]): boolean {
  return kept.length <= signatures.length && kept.every((signature, at) => signatures[at] === signature)
}

/** Identifies what a session was started with: it cannot change in a running program, so a call that differs starts another. */
export function fingerprintOf (model: string, instructions: string | undefined, tools: readonly ModelTool[]): string {
  return hash([model, instructions ?? '', tools.map((tool) => [tool.name, tool.description, tool.parameters])])
}

/** The words put before a turn that would otherwise begin with a slash. They begin with a letter, so the program never reads the turn as one of its commands. */
export const COMMAND_FRAME = 'User: '

/** Whether the program would take a turn for one of its own commands: the first character of it that is not white space or invisible is a slash. */
const BEGINS_WITH_SLASH = /^[\s\p{Cf}\p{Cc}]*\//u

/** The turn as text the program takes for words: one that begins with a slash, past white space and invisible characters, is framed. */
export function asPlainText (text: string): string {
  return BEGINS_WITH_SLASH.test(text) ? `${COMMAND_FRAME}${text}` : text
}

/** One line of the program's input: a user's turn, which is written only through here so that no turn reaches the program as a command. */
export function userLine (text: string): string {
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content: asPlainText(text) } })}\n`
}

/** The messages after the first `from` ones, as the text of one user's turn. */
export function turnText (input: readonly ModelMessage[], from: number): string {
  return input.slice(from).map(textOf).join('\n\n')
}

function describe (message: ModelMessage): string {
  if (message.role === 'user') return `User: ${textOf(message)}`
  if (message.role === 'tool') return `Result of the tool call ${message.toolCallId ?? ''}: ${textOf(message)}`
  return message.parts.map((part) => part.type === 'toolCall' ? `Assistant called the tool ${part.name ?? ''} (${part.id ?? ''}) with ${part.arguments ?? '{}'}` : `Assistant: ${part.text ?? ''}`).join('\n')
}

/**
 * The turn that starts a new session in the middle of a conversation: what was said, then what is asked now. A conversation that ends on a tool's
 * result asks the model to go on from it.
 */
export function replayText (input: readonly ModelMessage[]): string {
  if (input.length === 1 && input[0]?.role === 'user') return textOf(input[0])
  const last = input[input.length - 1]
  const earlier = input.slice(0, last?.role === 'user' ? -1 : undefined).map(describe).join('\n\n')
  const ask = last?.role === 'user' ? textOf(last) : 'Go on from the result above.'
  return `This conversation is already under way. What was said so far:\n\n${earlier}\n\n---\n\n${ask}`
}
