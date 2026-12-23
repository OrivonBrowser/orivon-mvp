import { describe, expect, it } from 'vitest'
import { capabilityProblem, checkRequest, itemProblem, requestProblem } from '../request-rules.js'
import type { ModelItem, ModelMessage, ModelRequest } from '../model-types.js'
import { INVALID_REQUESTS, VALID_REQUESTS } from './request-cases.js'

const user = (text = 'Hello'): ModelMessage => ({ role: 'user', parts: [{ type: 'text', text }] })
const asking = (...input: ModelMessage[]): ModelRequest => ({ input })

describe('the rules of a request', () => {
  it.each(VALID_REQUESTS)('accepts %s', (_name, request) => {
    expect(requestProblem(request)).toBeUndefined()
    expect(() => checkRequest(request)).not.toThrow()
  })

  it.each(INVALID_REQUESTS)('refuses %s', (_name, request) => {
    expect(requestProblem(request)).toBeTypeOf('string')
    expect(() => checkRequest(request)).toThrow(expect.objectContaining({ code: 'invalid' }))
  })

  it('refuses what the chosen model cannot do, and nothing else', () => {
    const tools = { ...asking(user()), tools: [{ name: 'ok', description: 'd', parameters: '{}' }] }
    const image = asking({ role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(1) }] })
    expect(capabilityProblem(tools, { tools: false, images: true })).toMatch(/tools/)
    expect(capabilityProblem(image, { tools: true, images: false })).toMatch(/images/)
    expect(capabilityProblem(tools, { tools: true, images: false })).toBeUndefined()
    expect(capabilityProblem(image, { tools: false, images: true })).toBeUndefined()
    expect(() => checkRequest(tools, { tools: false, images: false })).toThrow(expect.objectContaining({ code: 'invalid' }))
  })
})

describe('the rules of an item', () => {
  it.each<ModelItem>([
    { type: 'text', text: 'Hello' },
    { type: 'reasoning', text: 'Thinking' },
    { type: 'toolCall', id: 'c1', name: 'get_time', arguments: '{"zone":"UTC"}' },
    { type: 'usage', usage: { inputTokens: 5, outputTokens: 1 } }
  ])('accepts %j', (item) => {
    expect(itemProblem(item)).toBeUndefined()
  })

  it.each<[string, ModelItem]>([
    ['a text item with no text', { type: 'text' }],
    ['a text item that also holds usage', { type: 'text', text: 'x', usage: { inputTokens: 1, outputTokens: 1 } }],
    ['a reasoning item that also holds a tool call id', { type: 'reasoning', text: 'x', id: 'c' }],
    ['a tool call with no id', { type: 'toolCall', name: 'n', arguments: '{}' }],
    ['a tool call with an empty id', { type: 'toolCall', id: '', name: 'n', arguments: '{}' }],
    ['a tool call whose arguments are not JSON', { type: 'toolCall', id: 'c', name: 'n', arguments: '{oops' }],
    ['a tool call that also holds text', { type: 'toolCall', id: 'c', name: 'n', arguments: '{}', text: 'x' }],
    ['a usage item with no usage', { type: 'usage' }],
    ['a usage item that also holds text', { type: 'usage', text: 'x', usage: { inputTokens: 1, outputTokens: 1 } }],
    ['a usage item that counts half a token', { type: 'usage', usage: { inputTokens: 1.5, outputTokens: 1 } }],
    ['an item of a type the code does not have', { type: 'image' } as unknown as ModelItem]
  ])('refuses %s', (_name, item) => {
    expect(itemProblem(item)).toBeTypeOf('string')
  })
})
