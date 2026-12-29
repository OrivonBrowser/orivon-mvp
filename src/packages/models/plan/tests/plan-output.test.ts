import { describe, expect, it } from 'vitest'
import { callBound } from '../../../../standards/meter.js'
import { createOfficialRegistry } from '../../../../standards/official/index.js'
import type { ModelItem, ModelRequest } from '../../../../standards/llm/model-types.js'
import { PLAN_ADDED_TOKENS } from '../plan-connection.js'
import { BYTES_PER_OUTPUT_TOKEN, PLAN_HIDDEN_TOKENS, createOutputCut, cutUsage } from '../plan-output.js'

const text = (value: string): ModelItem => ({ type: 'text', text: value })
const textOf = (item: ModelItem | undefined): string => item?.text ?? ''

describe('the output limit kept on the plan\'s stream', () => {
  it('passes what is under the limit untouched, and does not end the stream', () => {
    const cut = createOutputCut(10)
    expect(cut.admit(text('a'.repeat(10)))).toEqual(text('a'.repeat(10)))
    expect(cut.admit({ type: 'reasoning', text: 'b'.repeat(10) })?.text).toBe('b'.repeat(10))
    expect(cut.reached).toBe(false)
  })

  it('cuts a text where the limit falls, and ends the stream there', () => {
    const cut = createOutputCut(10)
    const allowed = 10 * BYTES_PER_OUTPUT_TOKEN
    expect(cut.admit(text('a'.repeat(20)))).toEqual(text('a'.repeat(20)))
    const last = cut.admit(text('b'.repeat(20)))
    expect(textOf(last)).toBe('b'.repeat(allowed - 20))
    expect(cut.reached).toBe(true)
  })

  it('lets an item that fills the limit exactly through, and ends at the next item that holds anything', () => {
    const cut = createOutputCut(10)
    expect(textOf(cut.admit(text('a'.repeat(30))))).toBe('a'.repeat(30))
    expect(cut.reached).toBe(false)
    expect(cut.admit(text('b'))).toBeUndefined()
    expect(cut.reached).toBe(true)
  })

  it('counts reasoning and a tool call, drops a tool call that does not fit whole, and never counts a usage item', () => {
    const cut = createOutputCut(10)
    const usage: ModelItem = { type: 'usage', usage: { inputTokens: 5, outputTokens: 5 } }
    expect(cut.admit(usage)).toBe(usage)
    expect(cut.admit({ type: 'reasoning', text: 'r'.repeat(20) })).toBeDefined()
    expect(cut.admit({ type: 'toolCall', id: 'call_1', name: 'get_time', arguments: '{"zone":"UTC"}' })).toBeUndefined()
    expect(cut.reached).toBe(true)
  })

  it('cuts between two characters, never inside one', () => {
    const cut = createOutputCut(2)
    // six bytes are allowed; a three-byte letter fits twice and a fourth byte never half of one
    expect(textOf(cut.admit(text('€€€')))).toBe('€€')
    const wide = createOutputCut(1)
    expect(textOf(wide.admit(text('\u{1F600}')))).toBe('')
    expect(wide.reached).toBe(true)
  })
})

describe('the bytes the service sent', () => {
  it('are counted whole, whether the cut passed them, shortened them or dropped them, and a usage item adds none', () => {
    const cut = createOutputCut(10)
    cut.admit({ type: 'usage', usage: { inputTokens: 5, outputTokens: 5 } })
    expect(cut.received).toBe(0)
    cut.admit(text('a'.repeat(20)))
    expect(cut.received).toBe(20)
    cut.admit(text('b'.repeat(20)))
    expect(cut.received, 'the rest of the item the limit fell in was sent too').toBe(40)
    cut.admit({ type: 'reasoning', text: 'c'.repeat(5) })
    expect(cut.received).toBe(45)
  })

  it('include the name and the arguments of a tool call that was dropped', () => {
    const cut = createOutputCut(10)
    cut.admit(text('a'.repeat(25)))
    const call: ModelItem = { type: 'toolCall', id: 'call_1', name: 'get_time', arguments: '{"zone":"UTC"}' }
    expect(cut.admit(call)).toBeUndefined()
    expect(cut.received).toBe(25 + 'get_time'.length + '{"zone":"UTC"}'.length)
  })

  it('are counted in bytes, not letters', () => {
    const cut = createOutputCut(100)
    cut.admit(text('\u20ac'))
    expect(cut.received).toBe(3)
  })
})

describe('what a call that was cut is recorded as using', () => {
  const registry = createOfficialRegistry()
  const meter = registry.meterOf('LLM_0_1', 'respond')
  const respond = registry.lookup('LLM_0_1')?.functions['respond']
  const request: ModelRequest = { input: [{ role: 'user', parts: [{ type: 'text', text: 'Write a long story.' }, { type: 'image', mediaType: 'image/png', data: new Uint8Array(100) }] }], maxOutputTokens: 300 }

  it('is what the router counts a call that ends with no report, with what the route adds and the reasoning it never streams', () => {
    if (meter === null || respond === undefined) throw new Error('the official module does not state LLM_0_1 respond')
    const used = cutUsage(request, 300, 200)
    expect(used.outputTokens).toBe(300 + PLAN_HIDDEN_TOKENS)
    expect(used.inputTokens + used.outputTokens).toBe(callBound(meter, respond, [request]) + PLAN_ADDED_TOKENS + PLAN_HIDDEN_TOKENS)
  })

  it('is never less than the bytes the service sent, since a token of any model can be a single byte', () => {
    const cut = createOutputCut(10)
    // tokens of one byte each: the cut lets 30 bytes through for a limit of 10, and the service sent 40 and a dropped call besides
    cut.admit(text('x'.repeat(20)))
    cut.admit(text('x'.repeat(20)))
    cut.admit({ type: 'toolCall', id: 'call_1', name: 'get_time', arguments: '{"zone":"UTC"}' })
    expect(cut.received).toBe(62)
    expect(cutUsage(request, 10, cut.received).outputTokens).toBe(62 + PLAN_HIDDEN_TOKENS)
    expect(cutUsage(request, 10, cut.received).outputTokens).toBeGreaterThan(10 * BYTES_PER_OUTPUT_TOKEN)
  })

  it('is the limit when the service sent fewer bytes than that', () => {
    expect(cutUsage(request, 300, 5).outputTokens).toBe(300 + PLAN_HIDDEN_TOKENS)
  })

  it('names the route\'s added tokens as no less than the hosted default', () => {
    expect(PLAN_ADDED_TOKENS).toBeGreaterThanOrEqual(1000)
  })
})
