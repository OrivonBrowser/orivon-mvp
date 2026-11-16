// The request to the person's AI model, made from the transcript of a task. The loop keeps the transcript in its own message types; this turns it
// into the one shape `LLM_0_1.respond` takes. It is the one place a tool's result becomes text for the model, and it does so only through
// `wrapUntrusted`, so no result reaches the model unmarked.
import { contentText, getCurrentSystemPrompt, getCurrentTools } from '@earendil-works/pi-ai'
import type { Message, Tool } from '@earendil-works/pi-ai'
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

const textPart = (text: string): ModelPart[] => text.trim() === '' ? [] : [{ type: 'text', text }]

function toolOf (tool: Tool): ModelTool {
  const parameters = JSON.stringify(tool.parameters)
  return {
    name: tool.name.slice(0, MAX_TOOL_NAME_CHARS),
    description: tool.description.slice(0, MAX_TOOL_DESCRIPTION_CHARS),
    parameters: parameters.length <= MAX_TOOL_PARAMETER_CHARS ? parameters : '{"type":"object"}'
  }
}

/** The text of a tool's result: its words, and a line for each picture the agent does not show. */
function resultText (content: ReadonlyArray<{ readonly type: string }>): string {
  const words = contentText(content as Parameters<typeof contentText>[0], '\n')
  return content.some((part) => part.type === 'image') ? `${words}${words === '' ? '' : '\n'}${NO_IMAGES}` : words
}

function inputOf (message: Message): ModelInput | null {
  switch (message.role) {
    case 'system': return null
    case 'user': {
      const parts = textPart(typeof message.content === 'string' ? message.content : contentText(message.content, '\n'))
      return parts.length === 0 ? null : { role: 'user', parts }
    }
    case 'assistant': {
      const parts = message.content.flatMap((block): ModelPart[] => {
        if (block.type === 'text') return textPart(block.text)
        if (block.type !== 'toolCall') return []
        const encoded = JSON.stringify(block.arguments)
        return [{ type: 'toolCall', id: block.id, name: block.name, arguments: encoded.length <= MAX_ARGUMENT_CHARS ? encoded : '{}' }]
      })
      return parts.length === 0 ? null : { role: 'assistant', parts }
    }
    case 'toolResult':
      return { role: 'tool', toolCallId: message.toolCallId, parts: [{ type: 'text', text: wrapUntrusted(message.toolName, message.toolCallId, resultText(message.content)) }] }
  }
}

const encoder = new TextEncoder()
const bytesOf = (text: string): number => encoder.encode(text).length
/** What the structure of one input adds to its words: the role, the part types, the keys. */
const INPUT_OVERHEAD_BYTES = 64

/**
 * The bytes `message` adds to the request made of the transcript: the words of the input it becomes (a result as it is wrapped, a call's name, id and
 * arguments as they are sent), or for a system message its instructions and the tools it declares. Zero for a message that makes no input.
 */
export function requestBytes (message: Message): number {
  if (message.role === 'system') return bytesOf(JSON.stringify(message))
  const input = inputOf(message)
  if (input === null) return 0
  return INPUT_OVERHEAD_BYTES + input.parts.reduce((sum, part) => sum + (part.type === 'text' ? bytesOf(part.text) : bytesOf(part.id) + bytesOf(part.name) + bytesOf(part.arguments)), 0)
}

/** The request for the next step of a task: its instructions and tools as the transcript declares them now, and the newest messages that fit. */
export function requestFromTranscript (messages: readonly Message[], conversationId: string, maxOutputTokens: number): ModelRequest {
  const tools = getCurrentTools(messages).slice(0, MAX_TOOLS).map(toolOf)
  const input = messages.flatMap((message) => inputOf(message) ?? []).slice(-MAX_INPUT_MESSAGES)
  return {
    instructions: getCurrentSystemPrompt(messages).slice(0, MAX_INSTRUCTION_CHARS),
    maxOutputTokens,
    conversationId,
    input,
    ...(tools.length === 0 ? {} : { tools })
  }
}
