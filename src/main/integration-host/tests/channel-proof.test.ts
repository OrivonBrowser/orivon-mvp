import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NET, SITE, answersOf, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

/** Gives the integration a call to answer, and returns its id. */
async function serving (r: Rig): Promise<number> {
  const asked = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000 } })
  asked.catch(() => {})
  await settle()
  return callsOf(r.sent).at(-1)?.id ?? 0
}

async function request (r: Rig, message: Record<string, unknown>): Promise<void> {
  r.channel.receive({ type: 'call-code', id: 1, code: NET, fn: 'getBlockHeight', args: [], ...message })
  await settle()
}

describe('a request the integration makes with proof', () => {
  it('is answered with the value and what the provider that answered said of it, beside it', async () => {
    const r = rig()
    r.answerWith((_fn, _args, context) => { context.prove?.(812); return 7 })
    const id = await serving(r)
    await request(r, { serving: id, proof: 'with' })
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7, proven: true, block: 812 }])
  })

  it('is answered unproven when the provider said nothing', async () => {
    const r = rig()
    const id = await serving(r)
    await request(r, { serving: id, proof: 'with' })
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7, proven: false }])
  })

  it('ends unavailable with `only` when the provider did not say so, and answers with it when it did', async () => {
    const r = rig()
    const id = await serving(r)
    await request(r, { serving: id, proof: 'only' })
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'unavailable' }])
    r.answerWith((_fn, _args, context) => { context.prove?.(); return 8 })
    await request(r, { id: 2, serving: id, proof: 'only' })
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 2, ok: true, value: 8, proven: true })
  })

  it('is answered with the value alone when it did not ask, whatever the provider said', async () => {
    const r = rig()
    r.answerWith((_fn, _args, context) => { context.prove?.(812); return 7 })
    const id = await serving(r)
    await request(r, { serving: id })
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7 }])
  })

  it('is proven by the integration that answers it, never by the one that asks', async () => {
    const r = rig()
    const id = await serving(r)
    await request(r, { serving: id, proof: 'with' })
    r.channel.receive({ type: 'reply', id, ok: true, value: 9, proven: true, block: 5 })
    await settle()
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7, proven: false }])
  })

  it('refuses a stream asked with proof, and a proof that is neither with nor only, as a request it cannot read', async () => {
    const r = rig()
    const id = await serving(r)
    await request(r, { serving: id, proof: 'with', stream: true })
    await request(r, { id: 2, serving: id, proof: 'always' })
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: false, code: 'invalid' }, { type: 'answer', id: 2, ok: false, code: 'invalid' }])
    expect(r.strikes).toHaveLength(2)
  })
})

describe('a reply of the integration that says its answer is proven', () => {
  it('is told to the asker beside the value, with the block, and each call starts unproven', async () => {
    const r = rig()
    const marks: Array<number | undefined> = []
    const first = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000 }, proven: (block) => { marks.push(block) } })
    await settle()
    const [call] = callsOf(r.sent)
    r.channel.receive({ type: 'reply', id: call?.id, ok: true, value: 5, proven: true, block: 70 })
    await expect(first).resolves.toBe(5)
    const second = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000 }, proven: (block) => { marks.push(block) } })
    await settle()
    r.channel.receive({ type: 'reply', id: callsOf(r.sent).at(-1)?.id, ok: true, value: 6 })
    await expect(second).resolves.toBe(6)
    expect(marks).toEqual([70])
  })

  it('is dropped, with the answer unproven, when the block is no block number, and the call still answers', async () => {
    const r = rig()
    const marks: unknown[] = []
    const asked = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000 }, proven: (block) => { marks.push(block) } })
    await settle()
    r.channel.receive({ type: 'reply', id: callsOf(r.sent)[0]?.id, ok: true, value: 5, proven: true, block: 1.5 })
    await expect(asked).resolves.toBe(5)
    expect(marks).toEqual([undefined])
  })

  it('is no part of a failure: a failed reply that carries a mark is refused as a message the browser cannot read', async () => {
    const r = rig()
    const asked = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000 } })
    asked.catch(() => {})
    await settle()
    r.channel.receive({ type: 'reply', id: callsOf(r.sent)[0]?.id, ok: false, code: 'unavailable', proven: true })
    expect(r.strikes.at(-1)).toMatch(/cannot read/)
  })
})
