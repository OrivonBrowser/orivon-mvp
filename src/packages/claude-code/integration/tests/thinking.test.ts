// What the answer of the Claude Code program says of the model's thinking. The program does not print it in a conversation it is only asked questions in:
// each answer holds a thinking block whose every streamed piece has no words, with a signature after them (the events below have that shape, as recorded from
// a run). The reader of an answer says it with one reasoning item with no text, at the block's place, and nothing else of the answer changes.
import { describe, expect, it } from 'vitest'
import type { ModelItem } from '../../../../standards/llm/model-types.js'
import type { CliEvent } from '../cli-events.js'
import { readSegment } from '../claude-segment.js'
import type { SegmentFinal, SegmentSession } from '../claude-segment.js'
import { EventQueue } from '../event-queue.js'
import type { SessionEvent } from '../session.js'
import { TOOL_PREFIX } from '../limits.js'

const TOOL = `${TOOL_PREFIX}get_secret_word`
const SIGNATURE = 'CAQShAgKEAgTGAI4AUIIdGhpbmtpbmcSDPBGlNkhK3r9Atf8pBoMpNL'

const line = (event: CliEvent): SessionEvent => ({ kind: 'line', event })
const stream = (event: CliEvent): SessionEvent => line({ type: 'stream_event', event })
const init = line({ type: 'system', subtype: 'init', apiKeySource: 'none', tools: [TOOL], slash_commands: [], skills: [], mcp_servers: [{ name: 'orivon', status: 'connected' }] })
const usage = (output: number): object => ({ input_tokens: 2, cache_creation_input_tokens: 846, cache_read_input_tokens: 0, output_tokens: output })
const start = (id: string): SessionEvent => stream({ type: 'message_start', message: { id, role: 'assistant', content: [], usage: usage(1) } })
const opens = (index: number, block: object): SessionEvent => stream({ type: 'content_block_start', index, content_block: block })
const closes = (index: number): SessionEvent => stream({ type: 'content_block_stop', index })
const piece = (index: number, delta: object): SessionEvent => stream({ type: 'content_block_delta', index, delta })
const said = (index: number, value: string): SessionEvent => piece(index, { type: 'text_delta', text: value })
const thought = (index: number, value: string): SessionEvent => piece(index, { type: 'thinking_delta', thinking: value, estimated_tokens: null })
const signed = (index: number): SessionEvent => piece(index, { type: 'signature_delta', signature: SIGNATURE })
const finished = (id: string, content: object[]): SessionEvent => line({ type: 'assistant', message: { id, role: 'assistant', content, usage: usage(1) } })
const ends = (output: number): SessionEvent => stream({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: usage(output) })
const result = (output: number): SessionEvent => line({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', result: 'ok', usage: usage(output), num_turns: 1 })

/** The thinking block of a recorded answer: opened, two pieces with no words, the signature, printed whole, closed. */
const withheld = (index: number): SessionEvent[] => [
  opens(index, { type: 'thinking', thinking: '', signature: '' }), thought(index, ''), thought(index, ''), signed(index),
  finished('m1', [{ type: 'thinking', thinking: '', signature: SIGNATURE }]), closes(index)
]
/** The text block that follows it. */
const answered = (index: number, ...pieces: string[]): SessionEvent[] => [
  opens(index, { type: 'text', text: '' }), ...pieces.map((each) => said(index, each)), finished('m1', [{ type: 'text', text: pieces.join('') }]), closes(index)
]

function sessionOf (events: SessionEvent[]): SegmentSession {
  const queue = new EventQueue<SessionEvent>()
  for (const event of events) queue.push(event)
  return { started: false, expectedTools: new Set([TOOL]), version: '2.1.296', queue, pending: new Map(), errors: '' }
}

async function answer (events: SessionEvent[], cap = 8192): Promise<{ items: ModelItem[], final: SegmentFinal }> {
  const items: ModelItem[] = []
  const reading = readSegment(sessionOf(events), new AbortController().signal, cap)
  for (;;) {
    const step = await reading.next()
    if (step.done === true) return { items, final: step.value }
    items.push(step.value)
  }
}

const types = (items: readonly ModelItem[]): string[] => items.map((item) => item.type)

describe('the thinking of an answer of the program that does not print it', () => {
  it('is one reasoning item with no text, before the words that follow it, whatever pieces with no words and signature it came in', async () => {
    const { items, final } = await answer([init, start('m1'), ...withheld(0), ...answered(1, 'Cheapest ', 'purchase.'), ends(9), result(9)])
    expect(items.slice(0, 4)).toEqual([{ type: 'reasoning', text: '' }, { type: 'text', text: 'Cheapest ' }, { type: 'text', text: 'purchase.' }, { type: 'usage', usage: { inputTokens: 848, outputTokens: 9 } }])
    expect(items).toHaveLength(4)
    expect(final.stopReason).toBe('end')
    expect(JSON.stringify(items)).not.toContain(SIGNATURE)
  })

  it('is one item for each block, in the place the block has among the words', async () => {
    const { items, final } = await answer([init, start('m1'), ...withheld(0), ...answered(1, 'Looking.'), ...withheld(2), ends(20), result(20)])
    expect(types(items)).toEqual(['reasoning', 'text', 'reasoning', 'usage'])
    expect(items.filter((item) => item.type === 'reasoning')).toEqual([{ type: 'reasoning', text: '' }, { type: 'reasoning', text: '' }])
    expect(final.stopReason).toBe('end')
  })

  it('comes before the call that follows it, and the answer still ends for the call', async () => {
    const call = { kind: 'call' as const, call: { id: 'toolu_1', name: 'get_secret_word', arguments: {}, answer: () => true } }
    const used = [opens(1, { type: 'tool_use', id: 'toolu_1', name: TOOL }), finished('m1', [{ type: 'tool_use', id: 'toolu_1', name: TOOL, input: {} }]), closes(1)]
    const { items, final } = await answer([init, start('m1'), ...withheld(0), ...used, ends(20), call])
    expect(types(items)).toEqual(['reasoning', 'toolCall', 'usage'])
    expect(final.stopReason).toBe('tool')
  })

  it('is the same for a block the service redacted, which carries its payload and no words', async () => {
    const redacted = [opens(0, { type: 'redacted_thinking', data: 'AAAA' }), finished('m1', [{ type: 'redacted_thinking', data: 'AAAA' }]), closes(0)]
    const { items } = await answer([init, start('m1'), ...redacted, ...answered(1, 'Hi.'), ends(5), result(5)])
    expect(types(items)).toEqual(['reasoning', 'text', 'usage'])
    expect(items[0]).toEqual({ type: 'reasoning', text: '' })
  })

  it('is none when the block never ends, as an answer cut off in the middle of it', async () => {
    const { items } = await answer([init, start('m1'), opens(0, { type: 'thinking', thinking: '', signature: '' }), thought(0, ''), ends(3), result(3)])
    expect(types(items)).toEqual(['usage'])
  })

  it('leaves an answer that had no thinking block as it was', async () => {
    const { items } = await answer([init, start('m1'), ...answered(0, 'Hello', ', world'), ends(4), result(4)])
    expect(types(items)).toEqual(['text', 'text', 'usage'])
  })
})

describe('the thinking of an answer of the program that does print it', () => {
  it('keeps its words as reasoning items, and adds no item with no text for the block', async () => {
    const open = [opens(0, { type: 'thinking', thinking: '', signature: '' }), thought(0, 'The pens '), thought(0, 'come in threes.'), signed(0), finished('m1', [{ type: 'thinking', thinking: 'The pens come in threes.', signature: SIGNATURE }]), closes(0)]
    const { items } = await answer([init, start('m1'), ...open, ...answered(1, 'Four packs.'), ends(12), result(12)])
    expect(items.slice(0, 4)).toEqual([{ type: 'reasoning', text: 'The pens ' }, { type: 'reasoning', text: 'come in threes.' }, { type: 'text', text: 'Four packs.' }, { type: 'usage', usage: { inputTokens: 848, outputTokens: 12 } }])
    expect(items.filter((item) => item.type === 'reasoning' && item.text === '')).toEqual([])
  })

  it('keeps words that come after pieces with no words in the same block, with no item for the empty ones', async () => {
    const open = [opens(0, { type: 'thinking', thinking: '', signature: '' }), thought(0, ''), thought(0, 'Late words.'), closes(0)]
    const { items } = await answer([init, start('m1'), ...open, ...answered(1, 'Done.'), ends(6), result(6)])
    expect(items.filter((item) => item.type === 'reasoning')).toEqual([{ type: 'reasoning', text: 'Late words.' }])
  })

  it('is told apart from a block with none that comes in the same message, each by its own place', async () => {
    const open = [opens(0, { type: 'thinking', thinking: '', signature: '' }), thought(0, 'First, in words.'), closes(0)]
    const { items } = await answer([init, start('m1'), ...open, ...answered(1, 'Mid.'), ...withheld(2), ends(8), result(8)])
    expect(items.filter((item) => item.type === 'reasoning')).toEqual([{ type: 'reasoning', text: 'First, in words.' }, { type: 'reasoning', text: '' }])
  })
})

describe('what the item with no text costs an answer', () => {
  const body = [...answered(1, 'a'.repeat(400), 'b'.repeat(400))]
  const plain = [init, start('m1'), ...answered(0, 'a'.repeat(400), 'b'.repeat(400)), ends(60), result(60)]
  const thinking = [init, start('m1'), ...withheld(0), ...body, ends(60), result(60)]

  it('adds no byte or token: the usage and the stop of an answer are what they are without the thinking block', async () => {
    const without = await answer(plain)
    const withIt = await answer(thinking)
    expect(withIt.final).toEqual(without.final)
    expect(withIt.items.filter((item) => item.type !== 'reasoning')).toEqual(without.items)
  })

  it('cuts an answer at the output cap at the same place with it as without it', async () => {
    const cut = (events: SessionEvent[]): Promise<{ items: ModelItem[], final: SegmentFinal }> => answer(events, 100)
    const without = await cut([init, start('m1'), ...answered(0, 'a'.repeat(400), 'b'.repeat(400))])
    const withIt = await cut([init, start('m1'), ...withheld(0), ...body])
    expect(without.final).toMatchObject({ stopReason: 'length', cut: true })
    expect(withIt.final).toEqual(without.final)
    expect(withIt.items.filter((item) => item.type !== 'reasoning')).toEqual(without.items)
  })
})

describe('the estimate of thinking the program does not print', () => {
  const hidden = (count: number): SessionEvent[] => [
    opens(0, { type: 'thinking', thinking: '', signature: '' }),
    ...Array.from({ length: count }, () => piece(0, { type: 'thinking_delta', thinking: '', estimated_tokens: 100 }))
  ]

  it('cuts an answer at the output cap, and is counted in what the cut answer used', async () => {
    const { final } = await answer([init, start('m1'), ...hidden(6)], 500)
    expect(final).toMatchObject({ stopReason: 'length', cut: true, usage: { outputTokens: 500 } })
  })

  it('is in the count of a cancelled answer', async () => {
    let clock = 0
    const stop = new AbortController()
    const reading = readSegment(sessionOf([init, start('m1'), ...hidden(3)]), stop.signal, 8192, { now: () => (clock += 10_000) })
    for (let quiet = 0; quiet < 3; quiet += 1) expect((await reading.next()).done).not.toBe(true)
    stop.abort()
    let last = await reading.next()
    while (last.done !== true) last = await reading.next()
    expect(last.value).toMatchObject({ stopReason: 'cancelled', usage: { outputTokens: 300 } })
  })
})
