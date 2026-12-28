// What the program is told, from the whole conversation `LLM_0_1` carries on every call. The program keeps a conversation of its own, so each
// message is given a signature: a later call that holds the same messages as the session already has adds only what is new, and any other call
// starts the session again from a transcript.
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { base64 } from '../../../standards/llm/bytes.js'
import type { ModelItem, ModelMessage, ModelPart, ModelTool } from '../../../standards/llm/model-types.js'

const digest = (bytes: Uint8Array): string => bytesToHex(sha256(bytes)).slice(0, 24)
const hash = (value: unknown): string => digest(utf8ToBytes(JSON.stringify(value)))

/** A picture of a message: what the program is given as an image. */
export interface Picture {
  readonly mediaType: string
  readonly data: Uint8Array
}

/** What a user's turn is made of: text, or a picture. */
export type TurnBlock = { readonly type: 'text', readonly text: string } | ({ readonly type: 'image' } & Picture)

/** A user's turn: its text alone, or, when a picture is in it, the blocks in the order their parts were written. */
export type Turn = string | readonly TurnBlock[]

/** The text of a user's or a tool's message: its text parts, a line each. */
export const textOf = (message: ModelMessage): string => message.parts.filter((part) => part.type === 'text').map((part) => part.text ?? '').join('\n')

const pictureOf = (part: ModelPart): Picture => ({ mediaType: part.mediaType ?? '', data: part.data ?? new Uint8Array() })

/** The pictures of a message, in the order its parts hold them. */
export const picturesOf = (message: ModelMessage): Picture[] => message.parts.filter((part) => part.type === 'image').map(pictureOf)

/** What tells one picture from another in a signature: its kind and a digest of its bytes. */
const pictureSign = (picture: Picture): [string, string] => [picture.mediaType, digest(picture.data)]

/** A signature for each message. What the model said is known by the tool calls in it alone: the caller may keep or drop the rest. */
export function signaturesOf (input: readonly ModelMessage[]): string[] {
  return input.map((message) => {
    if (message.role === 'assistant') return `assistant:${hash(message.parts.filter((part) => part.type === 'toolCall').map((part) => part.id))}`
    return `${message.role}:${hash([message.toolCallId ?? '', textOf(message), ...picturesOf(message).map(pictureSign)])}`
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
export function fingerprintOf (model: string, effort: string | undefined, instructions: string | undefined, tools: readonly ModelTool[]): string {
  return hash([model, effort ?? '', instructions ?? '', tools.map((tool) => [tool.name, tool.description, tool.parameters])])
}

/** The words put before a turn that would otherwise begin with a slash. They begin with a letter, so the program never reads the turn as one of its commands. */
export const COMMAND_FRAME = 'User: '

/** Whether the program would take a turn for one of its own commands: the first character of it that is not white space or invisible is a slash. */
const BEGINS_WITH_SLASH = /^[\s\p{Cf}\p{Cc}]*\//u

/** The turn as text the program takes for words: one that begins with a slash, past white space and invisible characters, is framed. */
export function asPlainText (text: string): string {
  return BEGINS_WITH_SLASH.test(text) ? `${COMMAND_FRAME}${text}` : text
}

/** One line of the program's input: a user's turn, which is written only through here so that no turn reaches the program as a command. A picture is a base64 image block, the shape the program's stream-json input takes. */
export function userLine (turn: Turn): string {
  const content = typeof turn === 'string'
    ? asPlainText(turn)
    : turn.map((block) => block.type === 'text'
      ? { type: 'text', text: asPlainText(block.text) }
      : { type: 'image', source: { type: 'base64', media_type: block.mediaType, data: base64(block.data) } })
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`
}

/** The blocks of the messages in order: the text of a message is one block (a line per part, a blank line between messages) and a picture is a block of its own. No block is empty text, which the service refuses. */
function blocksOf (messages: readonly ModelMessage[]): TurnBlock[] {
  const blocks: TurnBlock[] = []
  for (const message of messages) {
    message.parts.forEach((part, at) => {
      if (part.type === 'image') {
        blocks.push({ type: 'image', ...pictureOf(part) })
        return
      }
      const last = blocks[blocks.length - 1]
      const text = part.text ?? ''
      if (last?.type === 'text') blocks[blocks.length - 1] = { type: 'text', text: `${last.text}${at === 0 ? '\n\n' : '\n'}${text}` }
      else blocks.push({ type: 'text', text })
    })
  }
  return blocks.filter((block) => block.type === 'image' || block.text !== '')
}

/** The messages after the first `from` ones, as one user's turn. */
export function turnOf (input: readonly ModelMessage[], from: number): Turn {
  const messages = input.slice(from)
  return messages.some((message) => picturesOf(message).length > 0) ? blocksOf(messages) : messages.map(textOf).join('\n\n')
}

const sizeWords = (bytes: number): string => bytes < 1024 ? `${String(bytes)} bytes` : `${String(Math.round(bytes / 1024))} KiB`

/** What stands in the transcript for a picture: the program is told it is there, or that it is not carried into a conversation that starts again. */
const noteOf = (picture: Picture, attached: boolean): string => attached
  ? `[a picture (${picture.mediaType}) is attached below]`
  : `[a picture (${picture.mediaType}, ${sizeWords(picture.data.byteLength)}) was here and is not carried into this restarted conversation]`

function describe (message: ModelMessage, attached: boolean): string {
  const notes = picturesOf(message).map((picture) => noteOf(picture, attached))
  const said = (text: string): string => [text, ...notes].filter((each) => each !== '').join(' ')
  if (message.role === 'user') return `User: ${said(textOf(message))}`
  if (message.role === 'tool') return `Result of the tool call ${message.toolCallId ?? ''}: ${said(textOf(message))}`
  return message.parts.map((part) => part.type === 'toolCall' ? `Assistant called the tool ${part.name ?? ''} (${part.id ?? ''}) with ${part.arguments ?? '{}'}` : `Assistant: ${part.text ?? ''}`).join('\n')
}

/**
 * The turn that starts a new session in the middle of a conversation: what was said, then what is asked now. A conversation that ends on a tool's
 * result asks the model to go on from it. The pictures of the last message go with the turn as pictures; those of every earlier message are named in the
 * transcript and left out, since a transcript is text.
 */
export function replayOf (input: readonly ModelMessage[]): Turn {
  const last = input[input.length - 1]
  if (input.length === 1 && last?.role === 'user') return turnOf(input, 0)
  const asking = last?.role === 'user'
  const earlier = input.slice(0, asking ? -1 : undefined).map((message, at, all) => describe(message, !asking && at === all.length - 1)).join('\n\n')
  const ask = asking ? textOf(last) : 'Go on from the result above.'
  const text = `This conversation is already under way. What was said so far:\n\n${earlier}\n\n---\n\n${ask}`
  const attached = last === undefined ? [] : picturesOf(last)
  return attached.length === 0 ? text : [{ type: 'text', text }, ...attached.map((picture): TurnBlock => ({ type: 'image', ...picture }))]
}
