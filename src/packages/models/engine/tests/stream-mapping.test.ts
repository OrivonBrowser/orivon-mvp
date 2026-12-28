import { describe, expect, it } from 'vitest'
import { KEEP_ALIVE_MS } from '../../../../standards/llm/keep-alive.js'
import { MAX_ITEM_TEXT, PiStreamFailure, mapPiEvents, usageOf } from '../stream-mapping.js'
import type { PiEvent, PiMessage } from '../stream-mapping.js'
import type { ModelFinal, ModelItem } from '../../../../standards/llm/model-types.js'
import { itemProblem } from '../../../../standards/llm/request-rules.js'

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

  it('ends the answer as length, without the call, when the arguments are more than an item may carry, counted as the service reports it', async () => {
    const { items, final } = await drain(of(
      { type: 'toolcall_end', toolCall: { id: 'c', name: 'n', arguments: { text: 'x'.repeat(70000) } } },
      { type: 'text_delta', delta: 'and more' },
      { type: 'done', reason: 'toolUse', message: message('toolUse', { usage: { input: 900, output: 17000, cacheRead: 0, cacheWrite: 0 } }) }
    ))
    expect(items).toEqual([{ type: 'usage', usage: { inputTokens: 900, outputTokens: 17000 } }])
    expect(final).toEqual({ stopReason: 'length', usage: { inputTokens: 900, outputTokens: 17000 } })
  })

  it('is a failure, never a count of nothing, when the stream ends without a stop after a call too long to carry', async () => {
    await expect(drain(of({ type: 'toolcall_end', toolCall: { id: 'c', name: 'n', arguments: { text: 'x'.repeat(70000) } } }))).rejects.toBeInstanceOf(PiStreamFailure)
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

describe('a model at work whose output is no item yet', () => {
  /** The events, each at the time (ms) it comes; the clock reads the time of the one last handed out. */
  async function timedRun (script: ReadonlyArray<readonly [number, PiEvent]>, closed?: { done: boolean }): Promise<{ items: ModelItem[], final: ModelFinal, kept: number }> {
    let clock = 0
    async function * events (): AsyncGenerator<PiEvent> {
      try {
        for (const [at, event] of script) { clock = at; yield event }
      } finally {
        if (closed !== undefined) closed.done = true
      }
    }
    let kept = 0
    const stream = mapPiEvents(events(), new AbortController().signal, { now: () => clock, onKept: () => { kept += 1 } })
    const items: ModelItem[] = []
    for (;;) {
      const step = await stream.next()
      if (step.done === true) return { items, final: step.value, kept }
      items.push(step.value)
    }
  }
  const second = 1000
  const written = (to: number, partial?: PiEvent['partial']): Array<readonly [number, PiEvent]> => Array.from({ length: to }, (_, step) => [(step + 1) * second, { type: 'toolcall_delta', contentIndex: 0, delta: '{"a":', ...(partial === undefined ? {} : { partial }) }] as const)
  const call = { id: 'call_1', name: 'write_file', arguments: { path: 'a.txt' } }

  it('sends a usage item for each interval of a tool call being written, over more than the router\'s idle time, then the call', async () => {
    const { items, final, kept } = await timedRun([
      [0, { type: 'toolcall_start', contentIndex: 0 }],
      ...written(72),
      [73 * second, { type: 'toolcall_end', contentIndex: 0, toolCall: call }],
      [73 * second, { type: 'done', reason: 'toolUse', message: message('toolUse') }]
    ])
    expect(items.map((item) => item.type)).toEqual([...Array.from({ length: Math.floor(72 * second / KEEP_ALIVE_MS) }, () => 'usage'), 'toolCall', 'usage'])
    expect(items.slice(0, -2)).toEqual(Array.from({ length: 14 }, () => ({ type: 'usage', usage: { inputTokens: 0, outputTokens: 0 } })))
    expect(items.at(-2)).toEqual({ type: 'toolCall', id: 'call_1', name: 'write_file', arguments: '{"path":"a.txt"}' })
    expect(final).toEqual({ stopReason: 'tool', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(kept).toBe(1)
    for (const item of items) expect(itemProblem(item)).toBeUndefined()
  })

  it('counts what the library says the message has used so far, when it says', async () => {
    const partial = { content: [], usage: { input: 900, output: 3, cacheRead: 100, cacheWrite: 0 } }
    const { items } = await timedRun([...written(11, partial), [12 * second, { type: 'done', reason: 'stop', message: message('stop') }]])
    expect(items.slice(0, 2)).toEqual([{ type: 'usage', usage: { inputTokens: 1000, outputTokens: 3, cachedInputTokens: 100 } }, { type: 'usage', usage: { inputTokens: 1000, outputTokens: 3, cachedInputTokens: 100 } }])
  })

  it('never says a count lower than one it said before in the answer, whatever the library says next', async () => {
    const high = { content: [], usage: { input: 900, output: 30, cacheRead: 0, cacheWrite: 0 } }
    const low = { content: [], usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0 } }
    const { items } = await timedRun([...written(5, high), ...written(10, low).slice(5), [11 * second, { type: 'done', reason: 'stop', message: message('stop') }]])
    const counts = items.flatMap((item) => item.type === 'usage' && item.usage !== undefined ? [item.usage.outputTokens] : [])
    expect(counts.slice(0, 2)).toEqual([30, 30])
  })

  it('sends one for a thinking block whose pieces have no words, then the item with no text, and none for pieces that have words', async () => {
    const { items, kept } = await timedRun([
      [0, { type: 'thinking_start', contentIndex: 0 }],
      ...Array.from({ length: 12 }, (_, step) => [(step + 1) * second, { type: 'thinking_delta', contentIndex: 0, delta: '' }] as const),
      [13 * second, { type: 'thinking_end', contentIndex: 0, content: '', partial: { content: [{ type: 'thinking', thinking: '', thinkingSignature: 'sig' }] } }],
      [13 * second, { type: 'done', reason: 'stop', message: message('stop') }]
    ])
    expect(items.map((item) => item.type)).toEqual(['usage', 'usage', 'reasoning', 'usage'])
    expect(items[2]).toEqual({ type: 'reasoning', text: '' })
    expect(kept).toBe(1)

    const worded = await timedRun([
      [0, { type: 'thinking_start', contentIndex: 0 }],
      ...Array.from({ length: 30 }, (_, step) => [(step + 1) * second, { type: 'thinking_delta', contentIndex: 0, delta: step % 2 === 0 ? 'word ' : '' }] as const),
      [31 * second, { type: 'done', reason: 'stop', message: message('stop') }]
    ])
    expect(worded.items.map((item) => item.type)).toEqual([...Array.from({ length: 15 }, () => 'reasoning'), 'usage'])
    expect(worded.kept).toBe(0)
  })

  it('sends none for a call written within the interval, and none while text comes', async () => {
    const quick = await timedRun([...written(4), [5 * second - 1, { type: 'toolcall_end', contentIndex: 0, toolCall: call }], [5 * second, { type: 'done', reason: 'toolUse', message: message('toolUse') }]])
    expect(quick.items.map((item) => item.type)).toEqual(['toolCall', 'usage'])
    const talking = await timedRun([...Array.from({ length: 30 }, (_, step) => [(step + 1) * second, step % 2 === 0 ? { type: 'text_delta', delta: 'a' } : { type: 'toolcall_delta', contentIndex: 1, delta: '{' }] as const), [31 * second, { type: 'done', reason: 'stop', message: message('stop') }]])
    expect(talking.items.filter((item) => item.type === 'usage')).toHaveLength(1)
    expect(talking.kept).toBe(0)
  })

  it('closes the library\'s events when the stream is ended before its end, as it did without this', async () => {
    const closed = { done: false }
    async function * events (): AsyncGenerator<PiEvent> {
      try {
        yield { type: 'text_delta', delta: 'Hi' }
        yield { type: 'text_delta', delta: ' there' }
      } finally { closed.done = true }
    }
    const stream = mapPiEvents(events(), new AbortController().signal, { now: () => 0 })
    expect((await stream.next()).value).toEqual({ type: 'text', text: 'Hi' })
    await stream.return({ stopReason: 'cancelled', usage: { inputTokens: 0, outputTokens: 0 } })
    expect(closed.done).toBe(true)
  })
})

describe('a tool call a server wrote loosely', () => {
  it('is given an id of its own when the server sends none, and a name in the characters a tool name has', async () => {
    const call = { id: '', name: 'functions.list_files', arguments: {} }
    const { items } = await drain(of({ type: 'toolcall_end', toolCall: call }, { type: 'toolcall_end', toolCall: call }, { type: 'done', reason: 'toolUse', message: message('toolUse') }))
    const calls = items.filter((item) => item.type === 'toolCall')
    expect(calls.map((item) => item.name)).toEqual(['functions_list_files', 'functions_list_files'])
    expect(new Set(calls.map((item) => item.id)).size).toBe(2)
    for (const item of items) expect(itemProblem(item)).toBeUndefined()
  })
})
