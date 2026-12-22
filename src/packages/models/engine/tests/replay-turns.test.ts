// What identifies a turn between two calls, and what of it is kept. The hash is tied to what `LLM_0_1` hands a caller: the items `mapPiEvents` makes of a finished
// message, held by a caller as it holds any turn, must hash to what the finished message itself hashes to, and no signature may be among them.
import { describe, expect, it } from 'vitest'
import { MAX_CALL_ARGUMENTS, MAX_ID, mapPiEvents } from '../stream-mapping.js'
import type { PiBlock, PiEvent, PiMessage } from '../stream-mapping.js'
import { finishedTurn, turnHash } from '../replay-turns.js'
import type { TurnCall } from '../replay-turns.js'


const SIGNATURE = 'EpoCsignature-that-only-the-service-can-check=='
const message = (stopReason: string): PiMessage => ({ stopReason, usage: { input: 10, output: 4, cacheRead: 0, cacheWrite: 0 } })
const call = (over: Partial<TurnCall> = {}): TurnCall => ({ id: 'toolu_1', name: 'get_time', arguments: { zone: 'UTC' }, ...over })
const thinking: PiBlock = { type: 'thinking', thinking: 'Weighing the options.', thinkingSignature: SIGNATURE }

const BASE = await turnHash(['Let me look.'], [call()])
const OTHERS: ReadonlyArray<readonly [string, string]> = [
  ['another word', await turnHash(['Let me check.'], [call()])],
  ['another id', await turnHash(['Let me look.'], [call({ id: 'toolu_2' })])],
  ['another name', await turnHash(['Let me look.'], [call({ name: 'get_date' })])],
  ['another argument', await turnHash(['Let me look.'], [call({ arguments: { zone: 'CET' } })])],
  ['an argument more', await turnHash(['Let me look.'], [call({ arguments: { zone: 'UTC', at: 1 } })])],
  ['no call', await turnHash(['Let me look.'], [])],
  ['a call more', await turnHash(['Let me look.'], [call(), call({ id: 'toolu_2' })])],
  ['no words', await turnHash([], [call()])]
]

describe('the hash of a turn', () => {
  it('is the same for the words held whole, in pieces, trimmed or with a blank piece, and for arguments written in another order', async () => {
    expect(await turnHash(['Let me ', 'look.'], [call()])).toBe(BASE)
    expect(await turnHash(['  Let me look.\n'], [call()])).toBe(BASE)
    expect(await turnHash(['Let me ', '\n\n', 'look.'], [call()])).toBe(BASE)
    expect(await turnHash(['Let me look.'], [call({ arguments: { zone: 'UTC' } })])).toBe(BASE)
    expect(await turnHash([], [call({ arguments: { b: { y: 1, x: [{ d: 1, c: 2 }] }, a: null } })])).toBe(await turnHash([], [call({ arguments: { a: null, b: { x: [{ c: 2, d: 1 }], y: 1 } } })]))
  })

  it.each(OTHERS)('is not the same for %s', (_why, other) => {
    expect(other).not.toBe(BASE)
  })

  it('tells two calls in one order from the same calls in the other', async () => {
    expect(await turnHash([], [call(), call({ id: 'toolu_2' })])).not.toBe(await turnHash([], [call({ id: 'toolu_2' }), call()]))
  })
})

describe('the turn a finished message stands as', () => {
  it('keeps its blocks in order, the signature among them, and nothing else the library holds of them', async () => {
    const turn = await finishedTurn([
      { ...thinking, thinkingSignature: SIGNATURE, extra: 'x' } as PiBlock,
      { type: 'text', text: 'Let me look.', textSignature: 'other' } as PiBlock,
      { type: 'toolCall', id: 'toolu_1', name: 'get_time', arguments: { zone: 'UTC' }, thoughtSignature: 'other' } as PiBlock,
      { type: 'thinking', thinking: '', thinkingSignature: 'opaque', redacted: true }
    ])
    expect(turn?.content).toEqual([
      { type: 'thinking', thinking: 'Weighing the options.', thinkingSignature: SIGNATURE },
      { type: 'text', text: 'Let me look.' },
      { type: 'toolCall', id: 'toolu_1', name: 'get_time', arguments: { zone: 'UTC' } },
      { type: 'thinking', thinking: '', thinkingSignature: 'opaque', redacted: true }
    ])
    expect(turn?.hash).toBe(await turnHash(['Let me look.'], [call()]))
    expect(turn?.bytes).toBe(Buffer.byteLength(JSON.stringify(turn?.content)))
  })

  it('is none when it holds no thinking, since sending it as history loses nothing', async () => {
    expect(await finishedTurn([{ type: 'text', text: 'Hello.' }])).toBeUndefined()
    expect(await finishedTurn([])).toBeUndefined()
  })

  it('is none when the thinking stands alone, with no words and no call the caller could hold', async () => {
    expect(await finishedTurn([thinking])).toBeUndefined()
    expect(await finishedTurn([thinking, { type: 'text', text: ' \n' }])).toBeUndefined()
  })

  it('is none when it holds a block this store does not know', async () => {
    expect(await finishedTurn([thinking, { type: 'text', text: 'Hello.' }, { type: 'image' }])).toBeUndefined()
  })

  it('is none when the caller would be handed less of a call than the model made: a long id or name, or arguments too long to carry', async () => {
    const text: PiBlock = { type: 'text', text: 'Hello.' }
    expect(await finishedTurn([thinking, text, { type: 'toolCall', id: 'x'.repeat(MAX_ID), name: 'get_time', arguments: {} }])).toBeDefined()
    expect(await finishedTurn([thinking, text, { type: 'toolCall', id: 'x'.repeat(MAX_ID + 1), name: 'get_time', arguments: {} }])).toBeUndefined()
    expect(await finishedTurn([thinking, text, { type: 'toolCall', id: 'toolu_1', name: 'n'.repeat(MAX_ID + 1), arguments: {} }])).toBeUndefined()
    expect(await finishedTurn([thinking, text, { type: 'toolCall', id: 'toolu_1', name: 'get_time', arguments: { text: 'x'.repeat(MAX_CALL_ARGUMENTS) } }])).toBeUndefined()
  })
})

describe('what `LLM_0_1` hands back of a finished message', () => {
  const content: PiBlock[] = [thinking, { type: 'text', text: 'Let me look at the clock, then at the calendar.' }, { type: 'toolCall', id: 'toolu_1', name: 'get_time', arguments: { zone: 'UTC' } }, { type: 'toolCall', id: 'toolu_2', name: 'get_date', arguments: { zone: 'UTC', format: 'iso' } }]
  const finished = { ...message('toolUse'), content }
  const events: PiEvent[] = [
    { type: 'thinking_start' },
    { type: 'thinking_delta', delta: 'Weighing ' },
    { type: 'thinking_delta', delta: 'the options.' },
    { type: 'thinking_end', partial: finished } as PiEvent,
    { type: 'text_delta', delta: 'Let me look at ' },
    { type: 'text_delta', delta: 'the clock, ' },
    { type: 'text_delta', delta: 'then at the calendar.' },
    { type: 'toolcall_end', toolCall: { id: 'toolu_1', name: 'get_time', arguments: { zone: 'UTC' } }, partial: finished } as PiEvent,
    { type: 'toolcall_end', toolCall: { id: 'toolu_2', name: 'get_date', arguments: { format: 'iso', zone: 'UTC' } }, partial: finished } as PiEvent,
    { type: 'done', reason: 'toolUse', message: finished }
  ]

  async function handed () {
    const stream = mapPiEvents((async function * () { yield * events })(), new AbortController().signal)
    const items = []
    for (;;) {
      const step = await stream.next()
      if (step.done === true) return { items, final: step.value }
      items.push(step.value)
    }
  }

  it('carries no signature, in any item or in the final value', async () => {
    const answer = await handed()
    expect(answer.items.map((item) => item.type)).toEqual(['reasoning', 'reasoning', 'text', 'text', 'text', 'toolCall', 'toolCall', 'usage'])
    expect(JSON.stringify(answer)).not.toContain(SIGNATURE)
    expect(JSON.stringify(answer)).not.toMatch(/signature/i)
  })

  it('is held by a caller as a turn that hashes to what the finished message hashes to, however the caller holds it', async () => {
    const { items } = await handed()
    const kept = await finishedTurn(content)
    const texts = items.flatMap((item) => item.type === 'text' ? [item.text ?? ''] : [])
    const calls = items.flatMap((item) => item.type === 'toolCall' ? [{ id: item.id ?? '', name: item.name ?? '', arguments: JSON.parse(item.arguments ?? '{}') as unknown }] : [])
    expect(calls).toHaveLength(2)
    expect(kept?.hash, 'as the pieces the stream came in').toBe(await turnHash(texts, calls))
    expect(kept?.hash, 'as one text').toBe(await turnHash([texts.join('')], calls))
    expect(kept?.hash, 'as one text whose end was trimmed').toBe(await turnHash([texts.join('').trimEnd()], calls))
  })
})
