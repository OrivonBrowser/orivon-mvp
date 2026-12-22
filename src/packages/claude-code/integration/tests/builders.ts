import type { ModelMessage, ModelRequest } from '../../../../standards/llm/model-types.js'

// The messages, tools and pictures the tests of the package build.

export const user = (text: string): ModelMessage => ({ role: 'user', parts: [{ type: 'text', text }] })
export const assistant = (...parts: ModelMessage['parts'][number][]): ModelMessage => ({ role: 'assistant', parts })
export const toolResult = (toolCallId: string, text: string): ModelMessage => ({ role: 'tool', toolCallId, parts: [{ type: 'text', text }] })
/** A picture part of `length` bytes, none of them the same as the next. */
export const picture = (length: number, mediaType = 'image/png'): ModelMessage['parts'][number] => ({ type: 'image', mediaType, data: Uint8Array.from({ length }, (_, at) => at % 251) })
export const withPictures = (message: ModelMessage, ...pictures: ModelMessage['parts'][number][]): ModelMessage => ({ ...message, parts: [...message.parts, ...pictures] })

export const TIME_TOOL = { name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{"query":{"type":"string"}}}' }
export const request = (input: ModelMessage[], over: Partial<ModelRequest> = {}): ModelRequest => ({ model: 'haiku', instructions: 'Answer briefly.', input, ...over })
/** A request that names no model: the provider's own choice answers it. */
export const unnamed = (input: ModelMessage[], over: Partial<ModelRequest> = {}): ModelRequest => ({ instructions: 'Answer briefly.', input, ...over })
