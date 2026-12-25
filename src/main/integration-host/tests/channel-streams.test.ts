// The streams a host's channel carries. A call the document answers with an async iterable is read by the router one item at a time, each
// read a `pull` the document answers with a `step`; a call the document makes for a stream is opened in the browser, read by the
// document's `pull`s, and ended by its `cancel`. Nothing is sent that was not asked for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { streamModuleJson } from '../../../standards/tests/module-fixture.js'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import type { InboundCall } from '../channel.js'
import { MAX_IN_FLIGHT, MAX_REQUESTS_IN_FLIGHT } from '../channel.js'
import { fail } from '../../../broker/errors.js'
import { BUDGET_REASON } from '../../../contracts/index.js'
import { OTHER_LANE_WINDOW, PAGE_LANE_ROOM } from '../channel-lane.js'
import { createInboundStream, failureOf } from '../channel-streams.js'
import { NET, NODE, SITE, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }
const streamRig = (): Rig => rig({ module: streamModuleJson() })
const pullsOf = (sent: readonly ToIntegration[]): Array<Extract<ToIntegration, { type: 'pull' }>> => sent.filter((message): message is Extract<ToIntegration, { type: 'pull' }> => message.type === 'pull')
const stepsOf = (sent: readonly ToIntegration[]): Array<Extract<ToIntegration, { type: 'step' }>> => sent.filter((message): message is Extract<ToIntegration, { type: 'step' }> => message.type === 'step')

function inbound (overrides: Partial<Omit<InboundCall, 'serves'>> = {}): InboundCall {
  const deadlineAt = overrides.deadlineAt ?? Date.now() + 10_000
  const base = { code: NET, fn: 'watchBlocks', args: [1], depth: 1, deadlineAt, signal: new AbortController().signal, ...overrides }
  return { ...base, serves: { caller: SITE, depth: base.depth, deadlineAt: base.deadlineAt } }
}

/** Asks the document for a call of the stream function, has it answer with a stream, and returns the stream the call resolved with. */
async function opened (r: Rig, overrides: Parameters<typeof inbound>[0] = {}): Promise<{ id: number, iterator: AsyncIterator<unknown, unknown, undefined> }> {
  const settled = r.channel.call(inbound(overrides))
  await settle()
  const id = callsOf(r.sent).at(-1)?.id ?? 0
  r.channel.receive({ type: 'reply', id, ok: true, stream: true })
  const stream = await settled as AsyncIterable<unknown, unknown, undefined>
  return { id, iterator: stream[Symbol.asyncIterator]() }
}

describe('a stream the document asks the browser to open', () => {
  it('is refused inside a call that ended, and opens nothing on the integration\'s own route', async () => {
    const r = rig({ module: streamModuleJson(), route: 'socks5' })
    const settled = r.channel.call(inbound())
    settled.catch(() => {})
    await settle()
    const id = callsOf(r.sent).at(-1)?.id ?? 0
    r.channel.receive({ type: 'reply', id, ok: true, value: 1 })
    await settled
    r.channel.receive({ type: 'call-code', id: 2, code: NET, fn: 'watchBlocks', args: [1], stream: true, serving: id })
    r.channel.receive({ type: 'pull', id: 2 })
    await settle()
    expect(r.seen).toEqual([])
    expect(r.sent.at(-1)).toMatchObject({ type: 'step', id: 2, ok: false })
  })
})

describe('a call the document answers with a stream', () => {
  it('resolves with a stream and sends nothing more until a read asks for an item', async () => {
    const r = streamRig()
    const { id } = await opened(r)
    await settle(1_000)
    expect(pullsOf(r.sent)).toEqual([])
    expect(id).toBeGreaterThan(0)
  })

  it('puts a pull to the document for each read, in order, and ends with the final value', async () => {
    const r = streamRig()
    const { id, iterator } = await opened(r)
    const first = iterator.next()
    await settle()
    expect(pullsOf(r.sent)).toEqual([{ type: 'pull', id }])
    r.channel.receive({ type: 'step', id, ok: true, done: false, value: 6 })
    await expect(first).resolves.toEqual({ done: false, value: 6 })

    const second = iterator.next()
    await settle()
    expect(pullsOf(r.sent)).toHaveLength(2)
    r.channel.receive({ type: 'step', id, ok: true, done: true, value: { sent: 1 } })
    await expect(second).resolves.toEqual({ done: true, value: { sent: 1 } })
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined })
    expect(pullsOf(r.sent)).toHaveLength(2)
  })

  it('rejects the read with the code the document reported, and the stream is over', async () => {
    const r = streamRig()
    const { id, iterator } = await opened(r)
    const read = iterator.next()
    await settle()
    r.channel.receive({ type: 'step', id, ok: false, code: 'invalid' })
    await expect(read).rejects.toMatchObject({ code: 'invalid' })
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined })
  })

  it('is not ended by the deadline of the call: the router bounds a stream by its own limits', async () => {
    const r = streamRig()
    const { id, iterator } = await opened(r, { deadlineAt: Date.now() + 2_000 })
    await settle(10_000)
    expect(r.sent.some((message) => message.type === 'cancel')).toBe(false)
    const read = iterator.next()
    await settle()
    r.channel.receive({ type: 'step', id, ok: true, done: false, value: 1 })
    await expect(read).resolves.toEqual({ done: false, value: 1 })
  })

  it('sends a cancel when the router gives the iterator back, and the read in progress is told it was ended', async () => {
    const r = streamRig()
    const { id, iterator } = await opened(r)
    const read = iterator.next()
    read.catch(() => {})
    await settle()
    await iterator.return?.(undefined)
    await expect(read).rejects.toMatchObject({ code: 'closed' })
    expect(r.sent.at(-1)).toEqual({ type: 'cancel', id })
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined })
  })

  it('sends a cancel when the asker leaves, even between reads', async () => {
    const r = streamRig()
    const asker = new AbortController()
    const { id, iterator } = await opened(r, { signal: asker.signal })
    asker.abort()
    expect(r.sent.at(-1)).toEqual({ type: 'cancel', id })
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined })
  })

  it('fails the read when the host goes', async () => {
    const r = streamRig()
    const { iterator } = await opened(r)
    const read = iterator.next()
    read.catch(() => {})
    await settle()
    r.channel.close()
    await expect(read).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('refuses a second read while one is waiting, and a step nobody asked for', async () => {
    const r = streamRig()
    const { id, iterator } = await opened(r)
    r.channel.receive({ type: 'step', id, ok: true, done: false, value: 1 })
    expect(r.strikes).toEqual(['a step nobody asked for'])
    const first = iterator.next()
    first.catch(() => {})
    await expect(iterator.next()).rejects.toMatchObject({ code: 'invalid' })
    r.channel.receive({ type: 'step', id, ok: true, done: false, value: 2 })
    await expect(first).resolves.toEqual({ done: false, value: 2 })
  })

  it('refuses an item that is not plain data within the size a stream may carry: a strike, a cancel, and the read unavailable', async () => {
    const r = streamRig()
    const { id, iterator } = await opened(r)
    const read = iterator.next()
    read.catch(() => {})
    await settle()
    r.channel.receive({ type: 'step', id, ok: true, done: false, value: () => 1 })
    await expect(read).rejects.toMatchObject({ code: 'unavailable' })
    expect(r.strikes.length).toBe(1)
    expect(r.sent.at(-1)).toEqual({ type: 'cancel', id })
  })

  it('holds a place among the calls in flight, and one of the calls the integration is handed at once, until the stream ends', async () => {
    const r = streamRig()
    const streams = []
    for (let index = 0; index < OTHER_LANE_WINDOW; index++) streams.push(await opened(r))
    for (let index = OTHER_LANE_WINDOW; index < MAX_IN_FLIGHT - PAGE_LANE_ROOM; index++) r.channel.call(inbound()).catch(() => {})
    await settle()
    expect(callsOf(r.sent).length).toBe(OTHER_LANE_WINDOW)
    await expect(r.channel.call(inbound())).rejects.toMatchObject({ code: 'limit' })
    const read = streams[0]!.iterator.next()
    await settle()
    r.channel.receive({ type: 'step', id: streams[0]!.id, ok: true, done: true, value: { sent: 0 } })
    await read
    await settle()
    expect(callsOf(r.sent).length).toBe(OTHER_LANE_WINDOW + 1)
  })

  it('does not take a second reply to a call it already holds a stream for', async () => {
    const r = streamRig()
    const { id } = await opened(r)
    r.channel.receive({ type: 'reply', id, ok: true, value: 1 })
    expect(r.strikes).toEqual(['a second reply to a call'])
  })
})

/** A provider's stream that yields `items` and returns `final`, with what the router did to it. */
function generator (items: readonly unknown[], final: unknown, log: string[] = []): AsyncGenerator<unknown, unknown, undefined> {
  return (async function * () {
    try {
      for (const item of items) {
        log.push(`yield ${String(item)}`)
        yield item
      }
      return final
    } finally {
      log.push('finished')
    }
  })()
}

describe('a call the document makes for a stream', () => {
  const callCode = (r: Rig, message: Record<string, unknown> = {}): void => {
    r.channel.receive({ type: 'call-code', id: 1, code: NET, fn: 'watchBlocks', args: [1], stream: true, ...message })
  }
  const pull = async (r: Rig, id = 1): Promise<void> => {
    r.channel.receive({ type: 'pull', id })
    await settle()
  }

  it('answers nothing to the call itself, reads only the first item to open the stream, and the rest as it is pulled', async () => {
    const r = streamRig()
    const log: string[] = []
    r.answerWith(() => generator([6, 7], { sent: 2 }, log))
    callCode(r)
    await settle()
    expect(r.sent).toEqual([])
    expect(log).toEqual(['yield 6'])
    await pull(r)
    expect(stepsOf(r.sent)).toEqual([{ type: 'step', id: 1, ok: true, done: false, value: 6 }])
    expect(log).toEqual(['yield 6'])
    await pull(r)
    expect(log).toEqual(['yield 6', 'yield 7'])
  })

  it('gives the items in order, then the final value, and frees the id', async () => {
    const r = streamRig()
    r.answerWith(() => generator([6, 7], { sent: 2 }))
    callCode(r)
    await pull(r)
    await pull(r)
    await pull(r)
    expect(stepsOf(r.sent).map((step) => step.ok && [step.done, step.value])).toEqual([[false, 6], [false, 7], [true, { sent: 2 }]])
    await pull(r)
    expect(stepsOf(r.sent).at(-1)).toEqual({ type: 'step', id: 1, ok: false, code: 'closed' })
    callCode(r)
    await pull(r)
    expect(stepsOf(r.sent).at(-1)).toMatchObject({ ok: true, value: 6 })
  })

  it('tells the first pull why a call was refused: a code the integration does not declare is denied', async () => {
    const r = streamRig()
    callCode(r, { code: 'ETH_NET_0_1' })
    await pull(r)
    expect(stepsOf(r.sent)).toEqual([{ type: 'step', id: 1, ok: false, code: 'denied' }])
  })

  it('refuses a function that does not stream, as the router does', async () => {
    const r = streamRig()
    callCode(r, { fn: 'getBlockHeight', args: [] })
    await pull(r)
    expect(stepsOf(r.sent)).toEqual([{ type: 'step', id: 1, ok: false, code: 'invalid' }])
  })

  it('ends the stream when the document cancels it: the provider\'s signal fires and its iterator is given back', async () => {
    const r = streamRig()
    const log: string[] = []
    r.answerWith(() => generator([6, 7], { sent: 2 }, log))
    callCode(r)
    await pull(r)
    r.channel.receive({ type: 'cancel', id: 1 })
    await settle()
    expect(r.seen[0]?.context.signal.aborted).toBe(true)
    expect(log).toContain('finished')
    await pull(r)
    expect(stepsOf(r.sent).at(-1)).toEqual({ type: 'step', id: 1, ok: false, code: 'closed' })
  })

  it('ends a stream whose grant was taken back: the next read is denied, the provider is cut off, and the place is free', async () => {
    const r = streamRig()
    const log: string[] = []
    r.answerWith(() => generator([6, 7], { sent: 2 }, log))
    callCode(r)
    await pull(r)
    r.ledger.revoke(NODE, NET, 'read')
    await settle()
    expect(r.seen[0]?.context.signal.aborted).toBe(true)
    await pull(r)
    expect(stepsOf(r.sent).at(-1)).toEqual({ type: 'step', id: 1, ok: false, code: 'denied' })
    expect(log).toContain('finished')
  })

  it('refuses a pull while one is waiting, with a strike', async () => {
    const r = streamRig()
    r.answerWith(() => new Promise(() => {}))
    callCode(r)
    r.channel.receive({ type: 'pull', id: 1 })
    r.channel.receive({ type: 'pull', id: 1 })
    await settle()
    expect(r.strikes).toEqual(['a pull while one is waiting'])
    expect(stepsOf(r.sent)).toEqual([{ type: 'step', id: 1, ok: false, code: 'invalid' }])
  })

  it('ends every stream when the host goes, and takes no pull after', async () => {
    const r = streamRig()
    const log: string[] = []
    r.answerWith(() => generator([6, 7], { sent: 2 }, log))
    callCode(r)
    await pull(r)
    r.channel.close()
    await settle()
    expect(log).toContain('finished')
  })

  it('holds one place among those in flight until it ends', async () => {
    const r = streamRig()
    r.answerWith(() => generator([6], { sent: 1 }))
    for (let id = 1; id <= MAX_REQUESTS_IN_FLIGHT; id++) callCode(r, { id })
    const steps = (): unknown[] => r.sent.filter((message) => message.type === 'step')
    callCode(r, { id: MAX_REQUESTS_IN_FLIGHT + 1 })
    r.channel.receive({ type: 'pull', id: MAX_REQUESTS_IN_FLIGHT + 1 })
    expect(steps()).toEqual([{ type: 'step', id: MAX_REQUESTS_IN_FLIGHT + 1, ok: false, code: 'limit' }])
    r.channel.receive({ type: 'cancel', id: 1 })
    callCode(r, { id: MAX_REQUESTS_IN_FLIGHT + 2 })
    // A stream the channel starts is answered by what it leads to, on a later turn; one it refuses is answered at once.
    r.channel.receive({ type: 'pull', id: MAX_REQUESTS_IN_FLIGHT + 2 })
    expect(steps()).toHaveLength(1)
    await settle()
    expect(steps()).toHaveLength(2)
  })

  it('tells the first read of a stream it did not start for too many requests that it was held back, whenever the read comes, and nothing before it', async () => {
    const r = streamRig()
    r.answerWith(() => generator([6], { sent: 1 }))
    for (let id = 1; id <= MAX_REQUESTS_IN_FLIGHT; id++) callCode(r, { id })
    callCode(r, { id: 900 })
    callCode(r, { id: 901 })
    await settle()
    expect(r.sent.filter((message) => 'id' in message && (message.id === 900 || message.id === 901))).toEqual([])
    r.channel.receive({ type: 'cancel', id: 901 })
    for (const id of [900, 900, 901, 902]) r.channel.receive({ type: 'pull', id })
    expect(r.sent.filter((message) => message.type === 'step').map((message) => [message.id, 'code' in message ? message.code : 'item'])).toEqual([[900, 'limit'], [900, 'closed'], [901, 'closed'], [902, 'closed']])
    expect(r.strikes).toEqual([])
  })
})

describe('how a failure is told to the document', () => {
  it('carries the budget reason for the limit that is a spent daily budget, and for no other', () => {
    expect(failureOf(fail('limit', 'the daily budget for this is spent', undefined, BUDGET_REASON))).toEqual({ ok: false, code: 'limit', platformCode: BUDGET_REASON })
    expect(failureOf(fail('limit', 'too many calls'))).toEqual({ ok: false, code: 'limit' })
    expect(failureOf(fail('limit', 'the engine said so', undefined, 'ENOSPC'))).toEqual({ ok: false, code: 'limit' })
    expect(failureOf(fail('timeout', 'slow', undefined, BUDGET_REASON))).toEqual({ ok: false, code: 'timeout' })
    expect(failureOf(new Error('not an Orivon error'))).toEqual({ ok: false, code: 'unavailable' })
  })
})

describe('a host that goes between two reads of a stream', () => {
  it('fails the next read with that error, once, and strikes nothing', async () => {
    const struck: string[] = []
    const { stream, fail: cut } = createInboundStream({ id: 1, send: () => true, release: () => {}, strike: (reason) => { struck.push(reason) } })
    const iterator = stream[Symbol.asyncIterator]()
    cut(fail('unavailable', 'the host is gone'))
    await expect(iterator.next()).rejects.toMatchObject({ code: 'unavailable' })
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined })
    expect(struck).toEqual([])
  })

  it('says nothing more to a reader that ended the stream itself', async () => {
    const { stream } = createInboundStream({ id: 1, send: () => true, release: () => {}, strike: () => {} })
    const iterator = stream[Symbol.asyncIterator]()
    await iterator.return?.()
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined })
  })
})
