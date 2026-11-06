// Requests of `LLM_0_1` with the verdict of the rules of the code: the table the shared validator and the scripted model are both held to.
import type { ModelMessage, ModelRequest } from '../model-types.js'

const user = (text = 'Hello'): ModelMessage => ({ role: 'user', parts: [{ type: 'text', text }] })
const asking = (...input: ModelMessage[]): ModelRequest => ({ input })
const tool = (name: string, parameters: string): NonNullable<ModelRequest['tools']>[number] => ({ name, description: 'd', parameters })

const call: ModelMessage = { role: 'assistant', parts: [{ type: 'toolCall', id: 'c1', name: 'get_time', arguments: '{}' }] }
const answer: ModelMessage = { role: 'tool', toolCallId: 'c1', parts: [{ type: 'text', text: '12:00' }] }
const picture: ModelMessage = { role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(1) }] }

export const VALID_REQUESTS: ReadonlyArray<readonly [string, ModelRequest]> = [
  ['a user message', asking(user())],
  ['a conversation that ends on a tool message', asking(user(), call, answer)],
  ['an image from the user', asking(picture)],
  ['a tool that takes no arguments', { ...asking(user()), tools: [tool('get_time', '{"type":"object","properties":{}}')] }]
]

export const INVALID_REQUESTS: ReadonlyArray<readonly [string, ModelRequest]> = [
  ['nothing to answer', asking()],
  ['a conversation that ends on the assistant', asking(user(), { role: 'assistant', parts: [{ type: 'text', text: 'Hi' }] })],
  ['a tool message with no call it answers', asking({ role: 'tool', parts: [{ type: 'text', text: 'ok' }] })],
  ['a tool message with an empty call id', asking({ role: 'tool', toolCallId: '', parts: [{ type: 'text', text: 'ok' }] })],
  ['an image from the assistant', asking({ role: 'assistant', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(1) }] }, user())],
  ['a tool call from the user', asking({ role: 'user', parts: [{ type: 'toolCall', id: 'c', name: 'n', arguments: '{}' }] })],
  ['a part of a type the code does not have', asking({ role: 'user', parts: [{ type: 'audio' } as never] })],
  ['a text part with no text', asking({ role: 'user', parts: [{ type: 'text' }] })],
  ['a text part that also holds an id', asking({ role: 'user', parts: [{ type: 'text', text: 'x', id: 'y' }] })],
  ['an image part with no bytes', asking({ role: 'user', parts: [{ type: 'image', mediaType: 'image/png' }] })],
  ['an image part that also holds text', asking({ role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(1), text: 'x' }] })],
  ['a tool call part with no arguments', asking({ role: 'assistant', parts: [{ type: 'toolCall', id: 'c', name: 'n' }] }, user())],
  ['a tool call part that also holds text', asking({ role: 'assistant', parts: [{ type: 'toolCall', id: 'c', name: 'n', arguments: '{}', text: 'x' }] }, user())],
  ['a tool name with a space', { ...asking(user()), tools: [tool('not a name', '{}')] }],
  ['a tool name longer than 64 characters', { ...asking(user()), tools: [tool('a'.repeat(65), '{}')] }],
  ['tool parameters that are not JSON', { ...asking(user()), tools: [tool('ok', 'not json')] }],
  ['tool parameters that are a JSON array', { ...asking(user()), tools: [tool('ok', '[]')] }]
]
