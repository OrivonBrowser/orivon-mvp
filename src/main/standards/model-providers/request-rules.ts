// What a request or an item of `LLM_0_1` must hold beyond its declared shape: the rules the type language cannot state (one payload for each
// part and item, a tool message that names the call it answers, a tool name of letters and digits, a model asked for what it cannot do).
// One list for every provider of this folder; the scripted model, a page that cannot import from here, is held to the same table by a test.
import { fail } from '../../../broker/errors.js'
import type { ModelEntry, ModelItem, ModelMessage, ModelPart, ModelRequest, ModelRole } from './model-types.js'

const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/

const PARTS_BY_ROLE: Readonly<Record<ModelRole, readonly ModelPart['type'][]>> = {
  user: ['text', 'image'],
  assistant: ['text', 'toolCall'],
  tool: ['text', 'image']
}

/** The one payload each kind of part holds, and no other field. */
const PART_FIELDS: Readonly<Record<ModelPart['type'], readonly string[]>> = {
  text: ['text'],
  image: ['mediaType', 'data'],
  toolCall: ['id', 'name', 'arguments']
}

/** The one payload each kind of item holds, and no other field. */
const ITEM_FIELDS: Readonly<Record<ModelItem['type'], readonly string[]>> = {
  text: ['text'],
  reasoning: ['text'],
  toolCall: ['id', 'name', 'arguments'],
  usage: ['usage']
}

const ALL_PART_FIELDS = ['text', 'mediaType', 'data', 'id', 'name', 'arguments'] as const
const ALL_ITEM_FIELDS = ['text', 'id', 'name', 'arguments', 'usage'] as const

const present = (record: object, field: string): boolean => (record as Record<string, unknown>)[field] !== undefined

/** Why `record` does not hold exactly the fields `required` among `all`, or undefined. */
function payloadProblem (record: object, all: readonly string[], required: readonly string[]): string | undefined {
  const held = all.filter((field) => present(record, field))
  if (required.some((field) => !held.includes(field))) return 'is missing its payload'
  if (held.some((field) => !required.includes(field))) return 'holds more than its payload'
  return undefined
}

function isJson (text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** Whether `text` is a JSON object written as text. */
export function isJsonObjectText (text: string): boolean {
  if (!isJson(text)) return false
  const parsed: unknown = JSON.parse(text)
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
}

function partProblem (message: ModelMessage, part: ModelPart): string | undefined {
  if (!Object.hasOwn(PART_FIELDS, part.type) || !PARTS_BY_ROLE[message.role].includes(part.type)) return `a ${message.role} message has no ${String(part.type)} part`
  const payload = payloadProblem(part, ALL_PART_FIELDS, PART_FIELDS[part.type])
  return payload === undefined ? undefined : `a ${part.type} part ${payload}`
}

/** Why the conversation breaks the rules of the code, or undefined. */
function inputProblem (input: readonly ModelMessage[]): string | undefined {
  if (input.length === 0) return 'there is nothing to answer'
  if (input[input.length - 1]?.role === 'assistant') return 'the conversation ends on the assistant'
  for (const message of input) {
    if (message.role === 'tool' && (message.toolCallId === undefined || message.toolCallId === '')) return 'a tool message names the call it answers'
    for (const part of message.parts) {
      const problem = partProblem(message, part)
      if (problem !== undefined) return problem
    }
  }
  return undefined
}

/** Why a tool the caller offers breaks the rules, or undefined. */
function toolsProblem (tools: ModelRequest['tools']): string | undefined {
  for (const tool of tools ?? []) {
    if (!TOOL_NAME.test(tool.name)) return 'a tool name is letters, digits, _ and -'
    if (!isJsonObjectText(tool.parameters)) return 'the parameters of a tool are a JSON object'
  }
  return undefined
}

/** Why `request` breaks the rules of the code whatever model answers it, or undefined. */
export function requestProblem (request: ModelRequest): string | undefined {
  return inputProblem(request.input) ?? toolsProblem(request.tools)
}

/** Why `request` asks `model` for what it cannot do, or undefined. */
export function capabilityProblem (request: ModelRequest, model: Pick<ModelEntry, 'tools' | 'images'>): string | undefined {
  if ((request.tools ?? []).length > 0 && !model.tools) return 'this model calls no tools'
  if (request.input.some((message) => message.parts.some((part) => part.type === 'image')) && !model.images) return 'this model reads no images'
  return undefined
}

/** Throws `invalid` for a request that breaks the rules of the code, before anything is sent anywhere. */
export function checkRequest (request: ModelRequest, model?: Pick<ModelEntry, 'tools' | 'images'>): void {
  const problem = requestProblem(request) ?? (model === undefined ? undefined : capabilityProblem(request, model))
  if (problem !== undefined) throw fail('invalid', problem)
}

const COUNTERS = ['inputTokens', 'outputTokens', 'cachedInputTokens', 'reasoningTokens'] as const

/** Why `item` is not an item of the code, or undefined: it holds the payload of its type and nothing else. */
export function itemProblem (item: ModelItem): string | undefined {
  if (!Object.hasOwn(ITEM_FIELDS, item.type)) return 'an item has a type of the code'
  const payload = payloadProblem(item, ALL_ITEM_FIELDS, ITEM_FIELDS[item.type])
  if (payload !== undefined) return `a ${item.type} item ${payload}`
  if (item.type === 'toolCall') {
    if ((item.id as string).length === 0) return 'a tool call has an id'
    if (!TOOL_NAME.test(item.name as string)) return 'a tool call names a tool in letters, digits, _ and -'
    if (!isJson(item.arguments as string)) return 'the arguments of a tool call are JSON text'
  }
  if (item.type === 'usage' && COUNTERS.some((counter) => item.usage?.[counter] !== undefined && !Number.isInteger(item.usage[counter]))) return 'a usage item counts whole tokens'
  return undefined
}
