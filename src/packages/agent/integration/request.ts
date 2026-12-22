// The request to the person's AI model, made from the transcript of a task. The loop keeps the transcript in its own message types; this turns it
// into the one shape `LLM_0_1.respond` takes. It is the one place a tool's result becomes text for the model, and it does so only through
// `wrapUntrusted`, so no result reaches the model unmarked. A picture a result carries goes with it only when the model reads pictures; otherwise
// the model is told there was one.
import { contentText, getCurrentSystemPrompt, getCurrentTools } from '@earendil-works/pi-ai'
import type { ImageContent, Message, Tool } from '@earendil-works/pi-ai'
import type { ModelInput, ModelPart, ModelRequest, ModelTool } from './answer.js'
import { wrapUntrusted } from './untrusted.js'

/** What the code allows in a request. */
export const MAX_INPUT_MESSAGES = 1024
const MAX_INSTRUCTION_CHARS = 65_536
const MAX_ARGUMENT_CHARS = 65_000
export const MAX_TOOLS = 128
export const MAX_TOOL_NAME_CHARS = 64
export const MAX_TOOL_DESCRIPTION_CHARS = 2048
/** A schema longer than this is replaced by an empty object, so a tool built from a module whose schema is longer is left out instead. */
export const MAX_TOOL_PARAMETER_CHARS = 16_384

const NO_IMAGES = '[an image was returned and is not shown]'
const NOT_SHOWN_TO_MODEL = '[a picture was returned and could not be shown to this model]'

/** The pictures `LLM_0_1` takes in a message: these kinds, and at most one MiB of bytes each. */
const PICTURE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const MAX_PICTURE_BYTES = 1024 * 1024
/** The longest base64 text of such a picture, so a longer one is never decoded. */
const MAX_PICTURE_BASE64_CHARS = Math.ceil(MAX_PICTURE_BYTES / 3) * 4

/** The bytes of a picture a result holds, or null when it is not one the code takes. Decoded once, however many requests carry it. */
const decoded = new WeakMap<ImageContent, Uint8Array | null>()
function picture (part: ImageContent): Uint8Array | null {
  const known = decoded.get(part)
  if (known !== undefined) return known
  let bytes: Uint8Array | null = null
  if (PICTURE_TYPES.includes(part.mimeType) && part.data.length <= MAX_PICTURE_BASE64_CHARS) {
    try {
      bytes = Uint8Array.from(atob(part.data), (char) => char.charCodeAt(0))
    } catch { /* not base64: no picture */ }
  }
  if (bytes !== null && (bytes.length === 0 || bytes.length > MAX_PICTURE_BYTES)) bytes = null
  decoded.set(part, bytes)
  return bytes
}

const imagesOf = (content: ReadonlyArray<{ readonly type: string }>): ImageContent[] => content.filter((part): part is ImageContent => part.type === 'image')

const textPart = (text: string): ModelPart[] => text.trim() === '' ? [] : [{ type: 'text', text }]

function toolOf (tool: Tool): ModelTool {
  const parameters = JSON.stringify(tool.parameters)
  return {
    name: tool.name.slice(0, MAX_TOOL_NAME_CHARS),
    description: tool.description.slice(0, MAX_TOOL_DESCRIPTION_CHARS),
    parameters: parameters.length <= MAX_TOOL_PARAMETER_CHARS ? parameters : '{"type":"object"}'
  }
}

/** The text of a tool's result: its words, and a line saying so when a picture of it is not shown. `images`: whether the model reads pictures. */
function resultText (content: ReadonlyArray<{ readonly type: string }>, images: boolean): string {
  const words = contentText(content as Parameters<typeof contentText>[0], '\n')
  const pictures = imagesOf(content)
  const note = pictures.length === 0 ? '' : !images ? NOT_SHOWN_TO_MODEL : pictures.some((each) => picture(each) === null) ? NO_IMAGES : ''
  return note === '' ? words : `${words}${words === '' ? '' : '\n'}${note}`
}

/** The pictures of a result that go to the model: none when it does not read them. */
const picturesOf = (content: ReadonlyArray<{ readonly type: string }>, images: boolean): ModelPart[] =>
  !images ? [] : imagesOf(content).flatMap((each): ModelPart[] => { const data = picture(each); return data === null ? [] : [{ type: 'image', mediaType: each.mimeType, data }] })

function inputOf (message: Message, images: boolean): ModelInput | null {
  switch (message.role) {
    case 'system': return null
    case 'user': {
      const parts = textPart(typeof message.content === 'string' ? message.content : contentText(message.content, '\n'))
      return parts.length === 0 ? null : { role: 'user', parts }
    }
    case 'assistant': {
      const parts = message.content.flatMap((block): ModelPart[] => {
        if (block.type === 'text') return textPart(block.text)
        // The reasoning of a step (a `thinking` block) is shown to the person and never sent back, so a request is the same with it or without it.
        if (block.type !== 'toolCall') return []
        const encoded = JSON.stringify(block.arguments)
        return [{ type: 'toolCall', id: block.id, name: block.name, arguments: encoded.length <= MAX_ARGUMENT_CHARS ? encoded : '{}' }]
      })
      return parts.length === 0 ? null : { role: 'assistant', parts }
    }
    case 'toolResult':
      return { role: 'tool', toolCallId: message.toolCallId, parts: [{ type: 'text', text: wrapUntrusted(message.toolName, message.toolCallId, resultText(message.content, images)) }, ...picturesOf(message.content, images)] }
  }
}

const encoder = new TextEncoder()
const bytesOf = (text: string): number => encoder.encode(text).length
/** What the structure of one input adds to its words: the role, the part types, the keys. */
const INPUT_OVERHEAD_BYTES = 64

/**
 * The bytes of the pictures `message` carries into the request, each counted as the base64 text it is held as, which is more than the bytes it sends: the
 * request as a whole is bounded, and a picture is most of it. Zero unless the model reads pictures (`images`).
 */
export function pictureBytes (message: Message, images: boolean): number {
  return message.role !== 'toolResult' || !images ? 0 : imagesOf(message.content).reduce((sum, each) => sum + (picture(each) === null ? 0 : each.data.length), 0)
}

/**
 * The bytes `message` adds to the request made of the transcript: the words of the input it becomes (a result as it is wrapped, a call's name, id and
 * arguments as they are sent), its pictures when the model reads them (`images`), or for a system message its instructions and the tools it declares.
 * Zero for a message that makes no input.
 */
export function requestBytes (message: Message, images = false): number {
  if (message.role === 'system') return bytesOf(JSON.stringify(message))
  const input = inputOf(message, images)
  if (input === null) return 0
  const words = input.parts.reduce((sum, part) => sum + (part.type === 'text' ? bytesOf(part.text) : part.type === 'image' ? 0 : bytesOf(part.id) + bytesOf(part.name) + bytesOf(part.arguments)), 0)
  return INPUT_OVERHEAD_BYTES + words + pictureBytes(message, images)
}

/** The request for the next step of a task: its instructions and tools as the transcript declares them now, and the newest messages that fit. `images`: whether the model reads the pictures that results carry. */
export function requestFromTranscript (messages: readonly Message[], conversationId: string, maxOutputTokens: number, images = false): ModelRequest {
  const tools = getCurrentTools(messages).slice(0, MAX_TOOLS).map(toolOf)
  const input = messages.flatMap((message) => inputOf(message, images) ?? []).slice(-MAX_INPUT_MESSAGES)
  return {
    instructions: getCurrentSystemPrompt(messages).slice(0, MAX_INSTRUCTION_CHARS),
    maxOutputTokens,
    conversationId,
    input,
    ...(tools.length === 0 ? {} : { tools })
  }
}
