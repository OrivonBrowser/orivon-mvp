import { describe, expect, it } from 'vitest'
import { MAX_ITEM_TEXT, PiStreamFailure, mapPiEvents, usageOf } from '../stream-mapping.js'
import type { PiEvent, PiMessage } from '../stream-mapping.js'
import type { ModelFinal, ModelItem } from '../model-types.js'
import { itemProblem } from '../request-rules.js'

const message = (stopReason: string, extra: Partial<PiMessage> = {}): PiMessage => ({ stopReason, usage: { input: 10, output: 4, cacheRead: 0, cacheWrite: 0 }, ...extra })

async function * of (...events: PiEvent[]): AsyncGenerator<PiEvent> { yield * events }

async function drain (events: AsyncIterable<PiEvent>, signal = new AbortController().signal): Promise<{ items: ModelItem[], final: ModelFinal }> {
  const stream = mapPiEvents(events, signal)
  const items: ModelItem[] = []
  for (;;) {
    const step = await stream.next()
    if (step.done === true) return { items, final: step.value }
    items.push(step.value)
  }
}

describe('the items of a stream', () => {
  it('turns text, reasoning and a tool call into items, then the total usage, and ends with a stop', async () => {
    const { items, final } = await drain(of(
      { type: 'start' },
      { type: 'thinking_delta', delta: 'Let me look.' },
      { type: 'text_delta', delta: 'Hello' },
      { type: 'text_delta', delta: ', world' },
      { type: 'toolcall_start' },
      { type: 'toolcall_end', toolCall: { id: 'call_1', name: 'get_time', arguments: { zone: 'UTC' } } },
      { type: 'done', reason: 'toolUse', message: message('toolUse') }
    ))
    expect(items).toEqual([
      { type: 'reasoning', text: 'Let me look.' },
      { type: 'text', text: 'Hello' },
      { type: 'text', text: ', world' },
      { type: 'toolCall', id: 'call_1', name: 'get_time', arguments: '{"zone":"UTC"}' },
      { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }
    ])
    expect(final).toEqual({ stopReason: 'tool', usage: { inputTokens: 10, outputTokens: 4 } })
    for (const item of items) expect(itemProblem(item)).toBeUndefined()
  })

  it('is one reasoning item with no text for a thinking block that ends with none of its words streamed, at the block\'s place, and that item is a valid one', async () => {
    const sent = { type: 'thinking' as const, thinking: '', thinkingSignature: 'sig' }
    const { items } = await drain(of(
      { type: 'thinking_start', contentIndex: 0 },
      { type: 'thinking_delta', contentIndex: 0, delta: '' },
      { type: 'thinking_end', contentIndex: 0, content: '', partial: { content: [sent] } },
      { type: 'text_delta', delta: 'Hello' },
      { type: 'done', reason: 'stop', message: message('stop') }
    ))
    expect(items).toEqual([{ type: 'reasoning', text: '' }, { type: 'text', text: 'Hello' }, { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }])
    for (const item of items) expect(itemProblem(item)).toBeUndefined()
  })

  it('is the same item for a block the library marks redacted, whatever placeholder words it holds, and none is a block with words', async () => {
    const redacted = { type: 'thinking' as const, thinking: '[Reasoning redacted]', thinkingSignature: 'opaque', redacted: true }
    const { items } = await drain(of(
      { type: 'thinking_start', contentIndex: 0 },
      { type: 'thinking_end', contentIndex: 0, content: redacted.thinking, partial: { content: [redacted] } },
      { type: 'thinking_start', contentIndex: 1 },
      { type: 'thinking_delta', contentIndex: 1, delta: 'Real words.' },
      { type: 'thinking_end', contentIndex: 1, content: 'Real words.', partial: { content: [redacted, { type: 'thinking', thinking: 'Real words.' }] } },
      { type: 'done', reason: 'stop', message: message('stop') }
    ))
    expect(items.filter((item) => item.type === 'reasoning')).toEqual([{ type: 'reasoning', text: '' }, { type: 'reasoning', text: 'Real words.' }])
  })

  it('leaves a thinking block that holds words it did not stream as it always did, since nothing says its words were withheld', async () => {
    const held = { type: 'thinking' as const, thinking: 'Words held.' }
    const { items } = await drain(of(
      { type: 'thinking_start', contentIndex: 0 },
      { type: 'thinking_end', contentIndex: 0, content: held.thinking, partial: { content: [held] } },
      { type: 'done', reason: 'stop', message: message('stop') }
    ))
    expect(items.map((item) => item.type)).toEqual(['usage'])
  })

  it.each([['stop', 'end'], ['length', 'length'], ['toolUse', 'end']] as const)('maps the stop %s to %s when no tool call was made', async (stop, expected) => {
    const { final } = await drain(of({ type: 'done', reason: stop, message: message(stop) }))
    expect(final.stopReason).toBe(expected)
  })

  it('skips an empty delta and cuts a long one into items an item may carry', async () => {
    const { items } = await drain(of(
      { type: 'text_delta', delta: '' },
      { type: 'text_delta', delta: 'x'.repeat(MAX_ITEM_TEXT * 2 + 5) },
      { type: 'done', reason: 'stop', message: message('stop') }
    ))
    const texts = items.filter((item) => item.type === 'text')
    expect(texts.map((item) => item.text?.length)).toEqual([MAX_ITEM_TEXT, MAX_ITEM_TEXT, 5])
  })

  it('counts cached tokens in the input and names them, and the reasoning tokens apart', () => {
    expect(usageOf({ input: 10, output: 5, cacheRead: 30, cacheWrite: 2, reasoning: 3 })).toEqual({ inputTokens: 42, outputTokens: 5, cachedInputTokens: 30, reasoningTokens: 3 })
    expect(usageOf({ input: -1, output: Number.NaN, cacheRead: 0, cacheWrite: 0 })).toEqual({ inputTokens: 0, outputTokens: 0 })
  })

  it('keeps an id and a name within what an item may carry', async () => {
    const { items } = await drain(of(
      { type: 'toolcall_end', toolCall: { id: 'i'.repeat(100), name: 'n'.repeat(100), arguments: {} } },
      { type: 'done', reason: 'toolUse', message: message('toolUse') }
    ))
    expect(items[0]).toMatchObject({ id: 'i'.repeat(64), name: 'n'.repeat(64) })
  })

  it('ends the answer as length, without the call, when the arguments are more than an item may carry', async () => {
    const { items, final } = await drain(of({ type: 'toolcall_end', toolCall: { id: 'c', name: 'n', arguments: { text: 'x'.repeat(70000) } } }))
    expect(items).toEqual([])
    expect(final.stopReason).toBe('length')
  })
})

describe('the end of a stream', () => {
  it('is cancelled, with what was counted, when the signal ended it', async () => {
    const controller = new AbortController()
    controller.abort()
    const { final } = await drain(of({ type: 'error', reason: 'aborted', error: message('aborted') }), controller.signal)
    expect(final).toEqual({ stopReason: 'cancelled', usage: { inputTokens: 10, outputTokens: 4 } })
  })

  it('is refused when the model said it would not answer', async () => {
    for (const said of ['Provider finish_reason: content_filter', 'The model refused to complete the request', 'Provider stopped with: sensitive']) {
      const { final } = await drain(of({ type: 'error', reason: 'error', error: message('error', { errorMessage: said }) }))
      expect(final.stopReason).toBe('refused')
    }
  })

  it('is a failure, carrying what the library said, for any other error', async () => {
    await expect(drain(of({ type: 'error', reason: 'error', error: message('error', { errorMessage: '429 rate limit' }) }))).rejects.toMatchObject({ name: 'PiStreamFailure', message: '429 rate limit' })
  })

  it('is a failure when the events end with no stop', async () => {
    await expect(drain(of({ type: 'text_delta', delta: 'Hi' }))).rejects.toBeInstanceOf(PiStreamFailure)
  })

  it('is cancelled when the signal ended a stream that sent no stop', async () => {
    const controller = new AbortController()
    controller.abort()
    const { final } = await drain(of(), controller.signal)
    expect(final.stopReason).toBe('cancelled')
  })
})
