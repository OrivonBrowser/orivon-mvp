import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHostRuntime, STREAM_READ_TIMEOUT_MS } from '../integration-host-surface.js'
import type { ChannelEnd, HostBridge, HostPull } from '../integration-host-surface.js'

// The streams a host document carries (integration-host-surface.ts): one it answers a call with, read by the browser's `pull`s, and one it
// opens with `callStream`, read by its own. Each read is a message either way; nothing is sent that was not asked for.

const CODE = 'ETH_NET_0_1_READONLY'

interface FakeEnd extends ChannelEnd { sent: unknown[], arrive: (data: unknown) => void }

function end (): FakeEnd {
  const port: FakeEnd = {
    sent: [],
    onmessage: null,
    start: () => {},
    close: () => {},
    postMessage: (message) => { port.sent.push(message) },
    arrive: (data) => { port.onmessage?.({ data }) }
  }
  return port
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const flush = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
const call = (id: number, fn = 'chainId'): unknown => ({ type: 'call', id, code: CODE, fn, args: [], depth: 1, deadlineAt: Date.now() + 10_000 })

/** A document that provides CODE with a dispatcher the test scripts, connected to a fake port. */
function provided (dispatch: Parameters<HostBridge['provide']>[2], pull: HostPull, abort: (id: number) => void = () => {}): { runtime: ReturnType<typeof createHostRuntime>, port: FakeEnd } {
  const runtime = createHostRuntime({ [CODE]: ['chainId'] })
  const port = end()
  runtime.accept(port)
  runtime.bridge.provide(CODE, ['chainId'], dispatch, abort, pull)
  port.sent.length = 0
  return { runtime, port }
}

describe('a call the document answers with a stream', () => {
  it('replies that a stream follows, with no value, and reads nothing until the browser pulls', async () => {
    const pull = vi.fn<HostPull>(async () => await Promise.resolve({ ok: true, done: false, value: 6 }))
    const { port } = provided(async () => await Promise.resolve({ ok: true, stream: true }), pull)

    port.arrive(call(7))
    await flush()

    expect(port.sent).toEqual([{ type: 'reply', id: 7, ok: true, stream: true }])
    expect(pull).not.toHaveBeenCalled()
  })

  it('answers each pull with a step, an item and then the final value, and lets the stream go once it is over', async () => {
    const steps = [{ ok: true, done: false, value: 6 }, { ok: true, done: true, value: { sent: 1 } }]
    const pull = vi.fn<HostPull>(async () => await Promise.resolve(steps.shift()))
    const { port } = provided(async () => await Promise.resolve({ ok: true, stream: true }), pull)
    port.arrive(call(7))
    await flush()

    port.arrive({ type: 'pull', id: 7 })
    await flush()
    port.arrive({ type: 'pull', id: 7 })
    await flush()
    port.arrive({ type: 'pull', id: 7 })
    await flush()

    expect(port.sent.slice(1)).toEqual([
      { type: 'step', id: 7, ok: true, done: false, value: 6 },
      { type: 'step', id: 7, ok: true, done: true, value: { sent: 1 } },
      { type: 'step', id: 7, ok: false, code: 'closed' }
    ])
    expect(pull).toHaveBeenCalledTimes(2)
    expect(pull).toHaveBeenCalledWith(7)
  })

  it('answers a pull of a call that holds no stream as closed, and calls nothing', async () => {
    const pull = vi.fn<HostPull>()
    const { port } = provided(async () => await Promise.resolve({ ok: true, value: 1 }), pull)

    port.arrive({ type: 'pull', id: 99 })
    await flush()

    expect(port.sent).toEqual([{ type: 'step', id: 99, ok: false, code: 'closed' }])
    expect(pull).not.toHaveBeenCalled()
  })

  it('tells the browser the code the page\'s stream failed with, and lets the stream go', async () => {
    const pull = vi.fn<HostPull>(async () => await Promise.resolve({ ok: false, code: 'timeout' }))
    const { port } = provided(async () => await Promise.resolve({ ok: true, stream: true }), pull)
    port.arrive(call(7))
    await flush()

    port.arrive({ type: 'pull', id: 7 })
    await flush()
    port.arrive({ type: 'pull', id: 7 })
    await flush()

    expect(port.sent.slice(1)).toEqual([{ type: 'step', id: 7, ok: false, code: 'timeout' }, { type: 'step', id: 7, ok: false, code: 'closed' }])
  })

  it('ends the stream and gives the page\'s iterator back when a step cannot cross the bridge', async () => {
    const aborted: number[] = []
    const pull = vi.fn<HostPull>(async () => await Promise.reject(new Error('a function cannot cross')))
    const { port } = provided(async () => await Promise.resolve({ ok: true, stream: true }), pull, (id) => { aborted.push(id) })
    port.arrive(call(7))
    await flush()

    port.arrive({ type: 'pull', id: 7 })
    await flush()

    expect(port.sent.slice(1)).toEqual([{ type: 'step', id: 7, ok: false, code: 'unavailable' }])
    expect(aborted).toEqual([7])
  })

  it('lets the page\'s iterator go on a cancel, whatever else is held, and answers a later pull closed', async () => {
    const aborted: number[] = []
    const pull = vi.fn<HostPull>(async () => await Promise.resolve({ ok: true, done: false, value: 1 }))
    const { port } = provided(async () => await Promise.resolve({ ok: true, stream: true }), pull, (id) => { aborted.push(id) })
    port.arrive(call(7))
    await flush()

    port.arrive({ type: 'cancel', id: 7 })
    port.arrive({ type: 'pull', id: 7 })
    await flush()

    expect(aborted).toEqual([7])
    expect(port.sent.slice(1)).toEqual([{ type: 'step', id: 7, ok: false, code: 'closed' }])
    expect(pull).not.toHaveBeenCalled()
  })

  it('replies unavailable, and holds no stream, when the reply cannot be posted', async () => {
    const pull = vi.fn<HostPull>()
    const { port } = provided(async () => await Promise.resolve({ ok: true, stream: true }), pull)
    const posted = port.postMessage
    let refuse = true
    port.postMessage = (message) => {
      if (refuse && (message as { stream?: unknown }).stream === true) { refuse = false; throw new Error('cannot clone') }
      posted(message)
    }

    port.arrive(call(7))
    await flush()
    port.arrive({ type: 'pull', id: 7 })
    await flush()

    expect(port.sent).toEqual([{ type: 'reply', id: 7, ok: false, code: 'unavailable' }, { type: 'step', id: 7, ok: false, code: 'closed' }])
    expect(pull).not.toHaveBeenCalled()
  })
})

describe('a stream the page opens with callStream', () => {
  const standing = (): { bridge: HostBridge, port: FakeEnd } => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    const port = end()
    runtime.accept(port)
    return { bridge: runtime.bridge, port }
  }

  it('posts one call-code for a stream and nothing else until the page reads', async () => {
    const { bridge, port } = standing()

    bridge.callStream(CODE, 'watchBlocks', [1], undefined)

    expect(port.sent).toEqual([{ type: 'call-code', id: 1, code: CODE, fn: 'watchBlocks', args: [1], stream: true }])
  })

  it('names the call it is made inside, when it is made inside one', () => {
    const { bridge, port } = standing()

    bridge.callStream(CODE, 'watchBlocks', [], 4)

    expect(port.sent).toEqual([{ type: 'call-code', id: 1, code: CODE, fn: 'watchBlocks', args: [], serving: 4, stream: true }])
  })

  it('posts a pull for each read and settles it with the step the browser answers', async () => {
    const { bridge, port } = standing()
    const stream = bridge.callStream(CODE, 'watchBlocks', [], undefined)

    const first = stream.next()
    expect(port.sent.at(-1)).toEqual({ type: 'pull', id: 1 })
    port.arrive({ type: 'step', id: 1, ok: true, done: false, value: 6 })
    await expect(first).resolves.toEqual({ done: false, value: 6 })

    const last = stream.next()
    port.arrive({ type: 'step', id: 1, ok: true, done: true, value: { sent: 1 } })
    await expect(last).resolves.toEqual({ done: true, value: { sent: 1 } })

    await expect(stream.next()).resolves.toEqual({ done: true, value: undefined })
    expect(port.sent.filter((message) => (message as { type: string }).type === 'pull')).toHaveLength(2)
  })

  it('rejects the read with the code the browser refused it with, and the stream is over', async () => {
    const { bridge, port } = standing()
    const stream = bridge.callStream(CODE, 'watchBlocks', [], undefined)

    const read = stream.next()
    port.arrive({ type: 'step', id: 1, ok: false, code: 'denied' })

    await expect(read).rejects.toMatchObject({ name: 'OrivonError', code: 'denied' })
    await expect(stream.next()).resolves.toEqual({ done: true, value: undefined })
  })

  it('rejects the read with the budget reason when the browser refused it for a spent budget, and with none for any other refusal', async () => {
    const { bridge, port } = standing()
    const budget = bridge.callStream(CODE, 'watchBlocks', [], undefined)
    const spent = budget.next()
    port.arrive({ type: 'step', id: 1, ok: false, code: 'limit', platformCode: 'budget' })
    await expect(spent).rejects.toMatchObject({ name: 'OrivonError', code: 'limit', platformCode: 'budget' })

    const rate = bridge.callStream(CODE, 'watchBlocks', [], undefined)
    const held = rate.next()
    port.arrive({ type: 'step', id: 2, ok: false, code: 'limit' })
    const refused = await held.catch((caught: unknown) => caught)
    expect(refused).toMatchObject({ code: 'limit' })
    expect(refused).not.toHaveProperty('platformCode')
  })

  it('takes one read at a time', async () => {
    const { bridge, port } = standing()
    const stream = bridge.callStream(CODE, 'watchBlocks', [], undefined)
    const first = stream.next()

    await expect(stream.next()).rejects.toMatchObject({ code: 'invalid' })
    port.arrive({ type: 'step', id: 1, ok: true, done: false, value: 1 })
    await expect(first).resolves.toEqual({ done: false, value: 1 })
  })

  it('gives up on a read the browser never answers', async () => {
    const { bridge } = standing()
    const stream = bridge.callStream(CODE, 'watchBlocks', [], undefined)
    const read = stream.next()
    read.catch(() => {})

    await vi.advanceTimersByTimeAsync(STREAM_READ_TIMEOUT_MS)

    await expect(read).rejects.toMatchObject({ code: 'timeout' })
    await expect(stream.next()).resolves.toEqual({ done: true, value: undefined })
  })

  it('posts a cancel when the page ends it, rejects the read in progress closed, and posts nothing for one that is over', async () => {
    const { bridge, port } = standing()
    const stream = bridge.callStream(CODE, 'watchBlocks', [], undefined)
    const read = stream.next()
    read.catch(() => {})

    stream.cancel()
    stream.cancel()

    await expect(read).rejects.toMatchObject({ code: 'closed' })
    expect(port.sent.filter((message) => (message as { type: string }).type === 'cancel')).toEqual([{ type: 'cancel', id: 1 }])
  })

  it('posts no cancel for a stream that ended with its final value', async () => {
    const { bridge, port } = standing()
    const stream = bridge.callStream(CODE, 'watchBlocks', [], undefined)
    const read = stream.next()
    port.arrive({ type: 'step', id: 1, ok: true, done: true, value: 'end' })
    await read

    stream.cancel()

    expect(port.sent.some((message) => (message as { type: string }).type === 'cancel')).toBe(false)
  })

  it('holds its call-code while the port is not there yet, and fails a read when the queue is full', async () => {
    const runtime = createHostRuntime({ [CODE]: ['chainId'] })
    for (let held = 0; held < 64; held++) runtime.bridge.callStream(CODE, 'watchBlocks', [], undefined)
    const refused = runtime.bridge.callStream(CODE, 'watchBlocks', [], undefined)

    await expect(refused.next()).rejects.toMatchObject({ code: 'limit' })
  })
})

async function noPull (): Promise<unknown> { return await Promise.resolve(null) }
