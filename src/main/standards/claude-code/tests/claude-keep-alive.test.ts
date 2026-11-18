// What an answer says while the program works and prints no item: a thought whose words it does not print, the input of a tool call it is writing, a request
// it waits to retry by itself. The reader sends a usage item for that quiet, at most one in `KEEP_ALIVE_MS`, so the router's idle time (60 s) does not end an answer whose model is at work.
// Events come with the time they arrive at, and the reader is given that clock: nothing here waits.
import { describe, expect, it } from 'vitest'
import { KEEP_ALIVE_MS } from '../../model-providers/keep-alive.js'
import type { ModelItem } from '../../model-providers/model-types.js'
import { USE_LIMITS } from '../../../../contracts/index.js'
import { readSegment } from '../claude-segment.js'
import type { SegmentFinal, SegmentSession } from '../claude-segment.js'
import { apiRetry } from '../cli-events.js'
import type { CliEvent, RetryError } from '../cli-events.js'
import type { SessionEvent } from '../claude-session.js'
import { EventQueue } from '../event-queue.js'
import { failureKindOf } from '../../model-providers/failure-kinds.js'
import { BRIDGE_TOOL_PREFIX } from '../limits.js'

const TOOL = `${BRIDGE_TOOL_PREFIX}get_secret_word`
const SECOND = 1000

const line = (event: CliEvent): SessionEvent => ({ kind: 'line', event })
const stream = (event: CliEvent): SessionEvent => line({ type: 'stream_event', event })
const init = line({ type: 'system', subtype: 'init', apiKeySource: 'none', tools: [TOOL], slash_commands: [], skills: [], mcp_servers: [{ name: 'orivon', status: 'connected' }] })
const usage = (output: number, input = 2): object => ({ input_tokens: input, cache_creation_input_tokens: 846, cache_read_input_tokens: 0, output_tokens: output })
const start = (id: string, output = 1, input = 2): SessionEvent => stream({ type: 'message_start', message: { id, role: 'assistant', content: [], usage: usage(output, input) } })
const opens = (index: number, block: object): SessionEvent => stream({ type: 'content_block_start', index, content_block: block })
const closes = (index: number): SessionEvent => stream({ type: 'content_block_stop', index })
const piece = (index: number, delta: object): SessionEvent => stream({ type: 'content_block_delta', index, delta })
const thought = (index: number, value: string): SessionEvent => piece(index, { type: 'thinking_delta', thinking: value, estimated_tokens: value === '' ? 50 : null })
const written = (index: number, json: string): SessionEvent => piece(index, { type: 'input_json_delta', partial_json: json })
const said = (index: number, value: string): SessionEvent => piece(index, { type: 'text_delta', text: value })
const finished = (id: string, content: object[]): SessionEvent => line({ type: 'assistant', message: { id, role: 'assistant', content, usage: usage(1), stop_reason: null } })
const ends = (output: number): SessionEvent => stream({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: usage(output) })
const result = (output: number): SessionEvent => line({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', result: 'ok', usage: usage(output), num_turns: 1 })

/** An event and the time, in ms from the start of the answer, it arrives at. */
type At = readonly [number, SessionEvent]
/** One event each second, from second `from` to second `to`, made from the second it arrives at. */
const each = (from: number, to: number, make: (second: number) => SessionEvent): At[] => Array.from({ length: to - from + 1 }, (_, step) => [(from + step) * SECOND, make(from + step)])

/** A queue that hands out each event at its time: the clock the reader is given reads the time of the last one handed out. */
function timed (script: readonly At[]): { session: SegmentSession, now: () => number } {
  const pending = [...script]
  let clock = 0
  class Timed extends EventQueue<SessionEvent> {
    override async next (): Promise<SessionEvent | 'timeout' | 'aborted'> {
      const step = pending.shift()
      if (step === undefined) return 'aborted'
      clock = step[0]
      return step[1]
    }
  }
  return { session: { started: false, expectedTools: new Set([TOOL]), version: '2.1.296', queue: new Timed(), pending: new Map(), errors: '' }, now: () => clock }
}

async function answer (script: readonly At[], cap = 8192): Promise<{ items: ModelItem[], final: SegmentFinal, kept: number, retried: RetryError[] }> {
  const { session, now } = timed(script)
  let kept = 0
  const retried: RetryError[] = []
  const items: ModelItem[] = []
  const reading = readSegment(session, new AbortController().signal, cap, { now, onKept: () => { kept += 1 }, onRetry: (error) => { retried.push(error) } })
  for (;;) {
    const step = await reading.next()
    if (step.done === true) return { items, final: step.value, kept, retried }
    items.push(step.value)
  }
}

const types = (items: readonly ModelItem[]): string[] => items.map((item) => item.type)
const usages = (items: readonly ModelItem[]): Array<{ inputTokens: number, outputTokens: number }> => items.flatMap((item) => item.type === 'usage' && item.usage !== undefined ? [{ inputTokens: item.usage.inputTokens, outputTokens: item.usage.outputTokens }] : [])

/** Whether no count of a run of usage items is lower than the one before, field by field. */
const neverLower = (counts: ReadonlyArray<{ inputTokens: number, outputTokens: number }>): boolean => counts.every((count, at) => at === 0 || (count.inputTokens >= (counts[at - 1]?.inputTokens ?? 0) && count.outputTokens >= (counts[at - 1]?.outputTokens ?? 0)))

const head: At[] = [[0, init], [0, start('m1')]]
const thinkingBlock = opens(0, { type: 'thinking', thinking: '', signature: '' })

describe('an answer whose model thinks and does not share the words', () => {
  it('sends a usage item for each interval of the thought, over more than the router\'s idle time, and no item with words', async () => {
    const seconds = USE_LIMITS.streamIdleMs / SECOND + 12
    const { items, final, kept } = await answer([...head, [0, thinkingBlock], ...each(1, seconds, () => thought(0, '')), [(seconds + 1) * SECOND, closes(0)], [(seconds + 1) * SECOND, ends(9)], [(seconds + 1) * SECOND, result(9)]])
    const quiet = items.filter((item) => item.type === 'usage').length - 1
    expect(quiet, 'one for every KEEP_ALIVE_MS of the thought').toBe(Math.floor(seconds * SECOND / KEEP_ALIVE_MS))
    expect(types(items).slice(0, quiet).every((type) => type === 'usage')).toBe(true)
    expect(types(items).slice(quiet)).toEqual(['reasoning', 'usage'])
    expect(items[quiet]).toEqual({ type: 'reasoning', text: '' })
    expect(usages(items)[0], 'the count the program gave when the message began').toEqual({ inputTokens: 848, outputTokens: 1 })
    expect(final.stopReason).toBe('end')
    expect(kept, 'told once for the answer, however many items it sent').toBe(1)
  })

  it('never goes longer than the router\'s idle time between two items while the thought goes on', async () => {
    const think = each(1, 90, () => thought(0, ''))
    const { session, now } = timed([...head, [0, thinkingBlock], ...think, [91 * SECOND, ends(9)], [91 * SECOND, result(9)]])
    const reading = readSegment(session, new AbortController().signal, 8192, { now })
    const arrivals: number[] = [0]
    for (;;) {
      const step = await reading.next()
      if (step.done === true) break
      arrivals.push(now())
    }
    const gaps = arrivals.slice(1).map((at, index) => at - (arrivals[index] ?? 0))
    expect(Math.max(...gaps)).toBeLessThan(USE_LIMITS.streamIdleMs)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(KEEP_ALIVE_MS)
  })

  it('sends none for a thought that is over before the interval has passed', async () => {
    const { items, kept } = await answer([...head, [0, thinkingBlock], ...each(1, 4, () => thought(0, '')), [5 * SECOND - 1, closes(0)], [5 * SECOND - 1, ends(9)], [5 * SECOND - 1, result(9)]])
    expect(types(items)).toEqual(['reasoning', 'usage'])
    expect(kept).toBe(0)
  })

  it('counts nothing a thought does not say: the count of a message that has not ended is the input it read and the output the program had given', async () => {
    const { items } = await answer([...head, [0, thinkingBlock], ...each(1, 12, () => thought(0, '')), [13 * SECOND, ends(300)], [13 * SECOND, result(300)]])
    expect(usages(items).slice(0, -1)).toEqual([{ inputTokens: 848, outputTokens: 1 }, { inputTokens: 848, outputTokens: 1 }])
    expect(usages(items).at(-1), 'the end of the message gives the count').toEqual({ inputTokens: 848, outputTokens: 300 })
  })

  it('keeps the words of a thought that does print them, and sends no usage item while they come', async () => {
    const words = each(1, 30, (second) => thought(0, second % 2 === 0 ? '' : `word ${String(second)} `))
    const { items, kept } = await answer([...head, [0, thinkingBlock], ...words, [31 * SECOND, closes(0)], [31 * SECOND, ends(9)], [31 * SECOND, result(9)]])
    expect(types(items).filter((type) => type === 'usage'), 'the end of the answer only').toHaveLength(1)
    expect(items.filter((item) => item.type === 'reasoning').map((item) => item.text)).toEqual(Array.from({ length: 15 }, (_, at) => `word ${String(at * 2 + 1)} `))
    expect(kept).toBe(0)
  })

  it('sends none while the answer\'s words come with empty pieces of thought among them', async () => {
    const mixed = each(1, 30, (second) => second % 2 === 0 ? thought(0, '') : said(1, `w${String(second)} `))
    const { items, kept } = await answer([...head, [0, opens(0, { type: 'thinking', thinking: '', signature: '' })], [0, opens(1, { type: 'text', text: '' })], ...mixed, [31 * SECOND, ends(9)], [31 * SECOND, result(9)]])
    expect(types(items).filter((type) => type === 'usage')).toHaveLength(1)
    expect(kept).toBe(0)
  })

  it('never says a count lower than one it said before, across a message that ended and the next one that began', async () => {
    const second: At[] = [[14 * SECOND, start('m2', 1, 400)], [14 * SECOND, thinkingBlock], ...each(15, 30, () => thought(0, '')), [31 * SECOND, ends(500)], [31 * SECOND, result(500)]]
    const { items } = await answer([...head, [0, thinkingBlock], ...each(1, 12, () => thought(0, '')), [13 * SECOND, ends(40)], ...second])
    const counts = usages(items)
    expect(counts.length, 'the thoughts of both messages said something').toBeGreaterThanOrEqual(4)
    expect(neverLower(counts)).toBe(true)
    expect(counts.at(-1)?.outputTokens, 'and the end of the answer is not under any of them').toBeGreaterThanOrEqual(Math.max(...counts.map((count) => count.outputTokens)))
  })
})

describe('an answer whose model writes the input of a tool call', () => {
  const call = { kind: 'call' as const, call: { id: 'toolu_1', name: 'get_secret_word', arguments: { text: 'x' }, answer: () => true } }
  const written1 = (to: number): At[] => each(1, to, (second) => written(1, `{"part${String(second)}":"${'x'.repeat(200)}"`))

  it('sends a usage item for each interval of it, then the call, and the answer still ends for the call', async () => {
    const full = [finished('m1', [{ type: 'tool_use', id: 'toolu_1', name: TOOL, input: { text: 'x' } }]), closes(1)]
    const { items, final, kept } = await answer([...head, [0, opens(1, { type: 'tool_use', id: 'toolu_1', name: TOOL })], ...written1(72), [73 * SECOND, full[0] as SessionEvent], [73 * SECOND, full[1] as SessionEvent], [73 * SECOND, ends(80)], [73 * SECOND, call]])
    expect(types(items)).toEqual([...Array.from({ length: 14 }, () => 'usage'), 'toolCall', 'usage'])
    expect(final.stopReason).toBe('tool')
    expect(kept).toBe(1)
    expect(neverLower(usages(items))).toBe(true)
  })

  it('counts what is sure and not the bytes it wrote, which an end of the message would then say were fewer', async () => {
    const { items } = await answer([...head, [0, opens(1, { type: 'tool_use', id: 'toolu_1', name: TOOL })], ...written1(12), [13 * SECOND, ends(40)], [13 * SECOND, result(40)]])
    expect(usages(items).slice(0, -1).every((count) => count.outputTokens === 1)).toBe(true)
    expect(usages(items).length).toBe(3)
    expect(usages(items).at(-1)?.outputTokens).toBe(40)
  })
})

describe('an answer in which the program prints nothing', () => {
  it('sends nothing of its own: with no event of work arriving, no usage item goes out however long the quiet', async () => {
    const { items } = await answer([...head, [0, thinkingBlock], [120 * SECOND, ends(9)], [120 * SECOND, result(9)]])
    expect(types(items)).toEqual(['usage'])
  })
})

/** A line the program prints each time it waits to retry a request: the words it uses for it, with the fields it adds that nothing here reads. */
const retries = (error: unknown, attempt = 1): SessionEvent => line({ type: 'system', subtype: 'api_retry', attempt, max_retries: 10, retry_delay_ms: 1000, error_status: 529, error, session_id: 'fixture', uuid: `retry-${String(attempt)}` })

describe('an answer whose program retries a request of its own', () => {
  it('sends a usage item for each interval of the retries, over more than the router\'s idle time, counts nothing the answer has not said, and is told of every retry', async () => {
    const seconds = USE_LIMITS.streamIdleMs / SECOND + 12
    const { items, final, kept, retried } = await answer([[0, init], ...each(1, seconds, (second) => retries('overloaded', second)), [(seconds + 1) * SECOND, start('m1')], [(seconds + 1) * SECOND, opens(0, { type: 'text', text: '' })], [(seconds + 1) * SECOND, said(0, 'Hi')], [(seconds + 1) * SECOND, ends(5)], [(seconds + 1) * SECOND, result(5)]])
    const quiet = items.filter((item) => item.type === 'usage').length - 1
    expect(quiet, 'one for every KEEP_ALIVE_MS of the retries').toBe(Math.floor(seconds * SECOND / KEEP_ALIVE_MS))
    expect(types(items)).toEqual([...Array.from({ length: quiet }, () => 'usage'), 'text', 'usage'])
    expect(usages(items).slice(0, quiet), 'the program has said nothing of the answer yet').toEqual(Array.from({ length: quiet }, () => ({ inputTokens: 0, outputTokens: 0 })))
    expect(neverLower(usages(items))).toBe(true)
    expect(final.stopReason).toBe('end')
    expect(kept, 'told once for the answer').toBe(1)
    expect(retried).toEqual(Array.from({ length: seconds }, () => 'overloaded'))
  })

  it('never goes longer than the router\'s idle time between two items while the retries go on, and never says a count lower than one it said before', async () => {
    const { session, now } = timed([[0, init], ...each(1, 40, (second) => retries('rate_limit', second)), [41 * SECOND, start('m1')], [41 * SECOND, opens(0, { type: 'thinking', thinking: '', signature: '' })], ...each(42, 70, () => thought(0, '')), [71 * SECOND, ends(9)], [71 * SECOND, result(9)]])
    const reading = readSegment(session, new AbortController().signal, 8192, { now })
    const arrivals: number[] = [0]
    const counts: Array<{ inputTokens: number, outputTokens: number }> = []
    for (;;) {
      const step = await reading.next()
      if (step.done === true) break
      arrivals.push(now())
      counts.push(...usages([step.value]))
    }
    const gaps = arrivals.slice(1).map((at, index) => at - (arrivals[index] ?? 0))
    expect(Math.max(...gaps)).toBeLessThanOrEqual(KEEP_ALIVE_MS)
    expect(neverLower(counts)).toBe(true)
    expect(counts.some((count) => count.inputTokens === 0), 'while the retries went on').toBe(true)
    expect(counts.some((count) => count.inputTokens === 848), 'and once the message began, the count it gave').toBe(true)
  })

  it('sends none for a run of retries that is over before the interval has passed, and still tells the report of each', async () => {
    const { items, kept, retried } = await answer([[0, init], ...each(1, 3, (second) => retries('server_error', second)), [4 * SECOND, start('m1')], [4 * SECOND, ends(5)], [4 * SECOND, result(5)]])
    expect(types(items)).toEqual(['usage'])
    expect(kept).toBe(0)
    expect(retried).toEqual(['server_error', 'server_error', 'server_error'])
  })

  it('sends nothing of its own when the retries stop: with no event arriving, no usage item goes out however long the quiet', async () => {
    const { items } = await answer([[0, init], ...each(1, 3, (second) => retries('overloaded', second)), [120 * SECOND, start('m1')], [120 * SECOND, ends(5)], [120 * SECOND, result(5)]])
    expect(types(items)).toEqual(['usage'])
  })

  it('ends a failure the program gives after its retries as the kind it was before, so the retries change no failure', async () => {
    const failed = line({ type: 'result', subtype: 'success', is_error: true, api_error_status: 529, result: 'API Error: 529 overloaded_error', usage: usage(0), num_turns: 1 })
    const { session, now } = timed([[0, init], ...each(1, 12, (second) => retries('overloaded', second)), [13 * SECOND, failed]])
    const reading = readSegment(session, new AbortController().signal, 8192, { now })
    const items: ModelItem[] = []
    let thrown: unknown
    try {
      for (;;) {
        const step = await reading.next()
        if (step.done === true) break
        items.push(step.value)
      }
    } catch (error) {
      thrown = error
    }
    expect(types(items), 'the usage items sent in the retries').toEqual(['usage', 'usage'])
    expect(failureKindOf(thrown)).toBe('rate-limit')
  })

  it('does not read a retry that is no retry: another system line, or a line of another type with the same words', async () => {
    const { items, kept, retried } = await answer([[0, init], ...each(1, 12, (second) => line({ type: second % 2 === 0 ? 'system' : 'notice', subtype: second % 2 === 0 ? 'status' : 'api_retry', error: 'overloaded' })), [13 * SECOND, start('m1')], [13 * SECOND, ends(5)], [13 * SECOND, result(5)]])
    expect(types(items)).toEqual(['usage'])
    expect(kept).toBe(0)
    expect(retried).toEqual([])
  })
})

describe('the line of a retry', () => {
  const read = (event: CliEvent): unknown => apiRetry(event)

  it('is read by the word for why, one of a closed list, and by nothing else it carries', () => {
    for (const error of ['overloaded', 'rate_limit', 'authentication_failed', 'server_error', 'cloud_credential_error', 'unknown']) expect(read({ type: 'system', subtype: 'api_retry', error })).toEqual({ error })
    expect(read({ type: 'system', subtype: 'api_retry', error: 'overloaded', attempt: 'x', max_retries: -1, retry_delay_ms: {}, error_status: null, no_response: { waited_ms: 1 }, extra: [1] })).toEqual({ error: 'overloaded' })
  })

  it('reads a word it does not know, and a value that is no word, as unknown, so no word of the program reaches a count', () => {
    for (const error of ['the service said sk-ant-0123 and a name', 'Overloaded', '', 7, null, undefined, { error: 'overloaded' }, ['overloaded']]) expect(read({ type: 'system', subtype: 'api_retry', error })).toEqual({ error: 'unknown' })
    expect(read({ type: 'system', subtype: 'api_retry' })).toEqual({ error: 'unknown' })
  })

  it('is no retry unless it is a system line of the subtype', () => {
    expect(read({ type: 'system', subtype: 'status', error: 'overloaded' })).toBeUndefined()
    expect(read({ type: 'result', subtype: 'api_retry', error: 'overloaded' })).toBeUndefined()
    expect(read({ type: 'system', error: 'overloaded' })).toBeUndefined()
    expect(read({ type: 'system', subtype: ['api_retry'], error: 'overloaded' })).toBeUndefined()
  })
})
