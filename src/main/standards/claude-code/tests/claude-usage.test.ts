// What a call of `LLM_0_1` reports it used when the Claude Code program answers it: the metering of a grant and the call record both read it.
// The events here have the shape the program prints (the counts are those of two recorded runs: one answer, and one answer that calls a tool),
// fed to the reader of an answer with no process behind it.
import { describe, expect, it } from 'vitest'
import type { ModelFinal, ModelItem } from '../../model-providers/model-types.js'
import { finalUsage, laterUsage } from '../cli-events.js'
import type { CliEvent } from '../cli-events.js'
import { readSegment } from '../claude-segment.js'
import type { SegmentSession } from '../claude-segment.js'
import { EventQueue } from '../event-queue.js'
import type { SessionEvent } from '../claude-session.js'
import { BRIDGE_TOOL_PREFIX } from '../limits.js'

const TOOL = `${BRIDGE_TOOL_PREFIX}get_secret_word`
const none = (): AbortSignal => new AbortController().signal

const line = (event: CliEvent): SessionEvent => ({ kind: 'line', event })
const init = line({ type: 'system', subtype: 'init', apiKeySource: 'none', tools: [TOOL], mcp_servers: [{ name: 'orivon', status: 'connected' }] })
const start = (id: string, usage: object): SessionEvent => line({ type: 'stream_event', event: { type: 'message_start', message: { id, usage } } })
const delta = (usage: object): SessionEvent => line({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage } })
const text = (value: string): SessionEvent => line({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: value } } })
const assistant = (id: string, usage: object, content: object[]): SessionEvent => line({ type: 'assistant', message: { id, role: 'assistant', content, usage } })
const result = (usage: object): SessionEvent => line({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', result: 'ok', usage, num_turns: 1 })

/** Counts as the program prints them: the cache fields and the extra detail that is not read. */
const counts = (input: number, written: number, read: number, output: number): object => ({ input_tokens: input, cache_creation_input_tokens: written, cache_read_input_tokens: read, output_tokens: output, service_tier: 'standard', cache_creation: { ephemeral_1h_input_tokens: written }, iterations: [{ type: 'message', input_tokens: input, output_tokens: output }] })

function sessionOf (events: SessionEvent[]): SegmentSession {
  const queue = new EventQueue<SessionEvent>()
  for (const event of events) queue.push(event)
  return { started: false, expectedTools: new Set([TOOL]), version: '2.1.296', queue, pending: new Map(), errors: '' }
}

async function answer (session: SegmentSession): Promise<{ items: ModelItem[], final: ModelFinal }> {
  const items: ModelItem[] = []
  const reading = readSegment(session, none())
  for (;;) {
    const step = await reading.next()
    if (step.done === true) return { items, final: step.value }
    items.push(step.value)
  }
}

describe('the usage an answer of the program reports', () => {
  it('counts every token the model read, the program\'s own system prompt and what it read from the cache among them, and the output it wrote', async () => {
    const { items, final } = await answer(sessionOf([init, start('m1', counts(2, 607, 0, 4)), text('ok'), assistant('m1', counts(2, 607, 0, 4), [{ type: 'text', text: 'ok' }]), delta(counts(2, 607, 0, 4)), result(counts(2, 607, 0, 4))]))
    expect(final).toEqual({ stopReason: 'end', usage: { inputTokens: 609, outputTokens: 4 } })
    expect(items.at(-1)).toEqual({ type: 'usage', usage: { inputTokens: 609, outputTokens: 4 } })
  })

  it('names what was read from the cache, and counts it in the input', async () => {
    const { final } = await answer(sessionOf([init, start('m1', counts(2, 94, 4037, 6)), text('ok'), assistant('m1', counts(2, 94, 4037, 6), [{ type: 'text', text: 'ok' }]), delta(counts(2, 94, 4037, 6)), result(counts(2, 94, 4037, 6))]))
    expect(final.usage).toEqual({ inputTokens: 4133, outputTokens: 6, cachedInputTokens: 4037 })
  })

  it('takes the output of a message from its end, not from the first count the program prints of it', async () => {
    const call = { kind: 'call' as const, call: { id: 'toolu_1', name: 'get_secret_word', arguments: {}, answer: () => true } }
    const message = [init, start('m1', counts(2, 4037, 0, 32)), assistant('m1', counts(2, 4037, 0, 32), [{ type: 'tool_use', id: 'toolu_1', name: TOOL, input: {} }]), delta(counts(2, 4037, 0, 61)), call]
    const { final } = await answer(sessionOf(message))
    expect(final).toEqual({ stopReason: 'tool', usage: { inputTokens: 4039, outputTokens: 61 } })
  })

  it('counts each segment of a turn that calls a tool by its own messages, so the segments add up to what the program says the turn used', async () => {
    const call = { kind: 'call' as const, call: { id: 'toolu_1', name: 'get_secret_word', arguments: {}, answer: () => true } }
    const session = sessionOf([init, start('m1', counts(2, 4037, 0, 32)), assistant('m1', counts(2, 4037, 0, 32), [{ type: 'tool_use', id: 'toolu_1', name: TOOL, input: {} }]), delta(counts(2, 4037, 0, 61)), call])
    const first = await answer(session)
    for (const event of [start('m2', counts(2, 94, 4037, 6)), text('pineapple'), assistant('m2', counts(2, 94, 4037, 6), [{ type: 'text', text: 'pineapple' }]), delta(counts(2, 94, 4037, 6)), result(counts(4, 4131, 4037, 67))]) session.queue.push(event)
    const second = await answer(session)
    expect(second.final).toEqual({ stopReason: 'end', usage: { inputTokens: 4133, outputTokens: 6, cachedInputTokens: 4037 } })
    const turn = { inputTokens: 4 + 4131 + 4037, outputTokens: 67 }
    expect(first.final.usage.inputTokens + second.final.usage.inputTokens).toBe(turn.inputTokens)
    expect(first.final.usage.outputTokens + second.final.usage.outputTokens).toBe(turn.outputTokens)
  })

  it('falls back to the turn\'s own total when the program printed no message of the answer', async () => {
    const { final } = await answer(sessionOf([init, result(counts(3, 10, 0, 9))]))
    expect(final.usage).toEqual({ inputTokens: 13, outputTokens: 9 })
  })

  it('reports a whole, non-negative count whatever the program printed', async () => {
    const { final } = await answer(sessionOf([init, start('m1', counts(2.4, 0, 0, 1)), assistant('m1', counts(2.4, 0, 0, 1), [{ type: 'text', text: 'ok' }]), delta({ input_tokens: 2.4, output_tokens: -5 }), result(counts(2, 0, 0, 1))]))
    expect(final.usage).toEqual({ inputTokens: 2, outputTokens: 1 })
  })

  it('takes the later of two counts of one message, field by field', () => {
    expect(laterUsage({ input: 5, output: 9, cached: 2 }, { input: 7, output: 4, cached: 0 })).toEqual({ input: 7, output: 9, cached: 2 })
    expect(finalUsage({ type: 'assistant' })).toBeUndefined()
  })
})
