// A request id that a frame still has open cannot be used again by that frame for a use.call or a use.stream: the first request
// keeps its place and settles by its own end, the second is invalid and never reaches the router, and the refusal is counted by
// the method and never by the id. Ids are the frame's own, so another frame or origin may use the same one.

import { describe, expect, it } from 'vitest'
import type { RequestEnvelope } from '../../../contracts/ipc.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { streamModuleJson } from '../../../standards/tests/module-fixture.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { RoutedStream, UseCtx } from '../../use-contracts.js'
import { openStream } from '../dispatch/use-stream.js'
import { handleControlRequest } from '../ipc.js'
import type { PortTransport } from '../relay/port-transport.js'
import { APP, OTHER, fakePortPair, fakeTransport, frameFor, stubBroker } from './ipc.test-helpers.js'

const NET = 'BTC_NET_0_1'
const STREAM = { code: NET, fn: 'watchBlocks', args: [1] }
const HEIGHT = { code: NET, fn: 'getBlockHeight', args: [] }
const tick = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

/** A router double: each call waits for the test to answer it, and each stream gives 1, 2, then its final value, once released. */
function world () {
  const ledger = new CodeGrantLedger({ now: Date.now })
  const registry = createStandardRegistry([streamModuleJson() as StandardModule])
  const real = createUseCapability({ ledger, standards: registry, now: Date.now, canonical: (origin) => origin })
  const refused: string[] = []
  const transport: PortTransport = { ...fakeTransport(fakePortPair().pair), onReusedId: (method) => { refused.push(method) } }
  for (const origin of [APP, OTHER]) real.grant(origin, real.plan(origin, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] })
  const calls: Array<{ readonly signal: AbortSignal, readonly answer: (value: unknown) => void }> = []
  const streams: Array<{ cancelled: boolean }> = []
  const held: Array<() => void> = []
  let hold = false
  const ctx: UseCtx & { requestGrant: undefined } = {
    requestGrant: undefined,
    standards: {
      useRouter: {
        hasProvider: () => true,
        call: async (_call, signal) => await new Promise((resolve) => { calls.push({ signal, answer: resolve }) }),
        stream: async () => {
          const made = { cancelled: false }
          streams.push(made)
          let index = 0
          const steps = [{ done: false, value: 1 }, { done: false, value: 2 }, { done: true, value: { sent: 2 } }]
          const stream: RoutedStream = { next: async () => steps[index++] ?? { done: true, value: undefined }, cancel: () => { made.cancelled = true } }
          if (hold) await new Promise<void>((resolve) => { held.push(resolve) })
          return stream
        }
      }
    }
  }
  return { real, broker: stubBroker([], { use: real }), transport, ctx, refused, calls, streams, hold: (on: boolean) => { hold = on }, release: () => { for (const resolve of held.splice(0)) resolve() } }
}

type World = ReturnType<typeof world>
let nextId = 0
const send = async (w: World, frame: ReturnType<typeof frameFor>, method: string, payload: unknown, id = `s${++nextId}`, transport: PortTransport | undefined = w.transport) =>
  await handleControlRequest(w.broker, frame, { id, method, payload, timeoutMs: 5_000 } satisfies RequestEnvelope<unknown>, transport, undefined, w.ctx)
const next = async (w: World, frame: ReturnType<typeof frameFor>, requestId: string): Promise<unknown> => (await send(w, frame, 'use.next', { requestId }) as { result?: unknown }).result

describe('a use.stream whose id is already open', () => {
  it('is refused while the first is still being opened, and the first opens as it would have', async () => {
    const w = world()
    w.hold(true)
    const frame = frameFor(APP)
    const first = send(w, frame, 'use.stream', STREAM, 'o1')
    await tick()

    expect(await send(w, frame, 'use.stream', STREAM, 'o1')).toMatchObject({ id: 'o1', ok: false, code: 'invalid' })
    expect(w.streams, 'the refused request never reached the router').toHaveLength(1)

    w.hold(false)
    w.release()
    expect(await first).toMatchObject({ ok: true })
    expect(await next(w, frame, 'o1')).toEqual({ done: false, value: 1 })
  })

  it('is refused once the first is open, which goes on reading and is the one a cancel reaches', async () => {
    const w = world()
    const frame = frameFor(APP)
    expect(await send(w, frame, 'use.stream', STREAM, 'o1')).toMatchObject({ ok: true })

    expect(await send(w, frame, 'use.stream', STREAM, 'o1')).toMatchObject({ ok: false, code: 'invalid' })
    expect(w.streams).toHaveLength(1)
    expect(await next(w, frame, 'o1')).toEqual({ done: false, value: 1 })

    await send(w, frame, 'use.cancel', { requestId: 'o1' })
    expect(w.streams[0]?.cancelled).toBe(true)
  })

  it('is refused by the stream\'s own table even when no pending table is kept', async () => {
    const w = world()
    const frame = frameFor(APP)
    expect(await send(w, frame, 'use.stream', STREAM, 'o1', undefined)).toMatchObject({ ok: true })
    expect(await send(w, frame, 'use.stream', STREAM, 'o1', undefined)).toMatchObject({ ok: false, code: 'invalid' })
    expect(w.streams).toHaveLength(1)
  })

  it('may use the id again once the first ended, however it ended', async () => {
    const w = world()
    const frame = frameFor(APP)
    await send(w, frame, 'use.stream', STREAM, 'read')
    for (let step = 0; step < 3; step++) await send(w, frame, 'use.next', { requestId: 'read' })
    expect(await send(w, frame, 'use.stream', STREAM, 'read')).toMatchObject({ ok: true })

    await send(w, frame, 'use.stream', STREAM, 'cancelled')
    await send(w, frame, 'use.cancel', { requestId: 'cancelled' })
    expect(await send(w, frame, 'use.stream', STREAM, 'cancelled')).toMatchObject({ ok: true })
    expect(w.refused).toEqual([])
  })
})

describe('a use.call whose id is already open', () => {
  it('is refused without reaching the router, and the first settles with its own answer', async () => {
    const w = world()
    const frame = frameFor(APP)
    const first = send(w, frame, 'use.call', HEIGHT, 'c1')
    await tick()

    expect(await send(w, frame, 'use.call', HEIGHT, 'c1')).toMatchObject({ id: 'c1', ok: false, code: 'invalid' })
    expect(w.calls, 'the refused request never reached the router').toHaveLength(1)

    w.calls[0]?.answer(7)
    expect(await first).toMatchObject({ id: 'c1', ok: true, result: 7 })
  })

  it('leaves the first the one a cancel reaches', async () => {
    const w = world()
    const frame = frameFor(APP)
    const first = send(w, frame, 'use.call', HEIGHT, 'c1')
    await tick()
    await send(w, frame, 'use.call', HEIGHT, 'c1')

    await send(w, frame, 'use.cancel', { requestId: 'c1' })
    expect(w.calls[0]?.signal.aborted).toBe(true)
    expect(await first).toMatchObject({ ok: false, code: 'closed' })
  })

  it('may use the id again once the first answered', async () => {
    const w = world()
    const frame = frameFor(APP)
    const first = send(w, frame, 'use.call', HEIGHT, 'c1')
    await tick()
    w.calls[0]?.answer(7)
    await first

    const again = send(w, frame, 'use.call', HEIGHT, 'c1')
    await tick()
    expect(w.calls).toHaveLength(2)
    w.calls[1]?.answer(8)
    expect(await again).toMatchObject({ ok: true, result: 8 })
  })
})

describe('one id across the two kinds', () => {
  it('refuses a use.call under the id of an open stream, which a cancel meant for the call would otherwise end', async () => {
    const w = world()
    const frame = frameFor(APP)
    await send(w, frame, 'use.stream', STREAM, 'x1')

    expect(await send(w, frame, 'use.call', HEIGHT, 'x1')).toMatchObject({ ok: false, code: 'invalid' })
    expect(w.calls).toHaveLength(0)
    expect(await next(w, frame, 'x1')).toEqual({ done: false, value: 1 })
  })

  it('refuses a use.stream under the id of a call still pending', async () => {
    const w = world()
    const frame = frameFor(APP)
    const call = send(w, frame, 'use.call', HEIGHT, 'x1')
    await tick()

    expect(await send(w, frame, 'use.stream', STREAM, 'x1')).toMatchObject({ ok: false, code: 'invalid' })
    expect(w.streams).toHaveLength(0)
    w.calls[0]?.answer(1)
    expect(await call).toMatchObject({ ok: true, result: 1 })
  })
})

describe('ids belong to a frame and its origin', () => {
  it('lets another frame of the origin and a frame of another origin use the same id, each with its own stream', async () => {
    const w = world()
    const frames = [frameFor(APP), frameFor(APP), frameFor(OTHER)]
    for (const frame of frames) expect(await send(w, frame, 'use.stream', STREAM, 'o1')).toMatchObject({ ok: true })
    expect(w.streams).toHaveLength(3)
    expect(w.refused).toEqual([])

    await send(w, frames[0] as ReturnType<typeof frameFor>, 'use.cancel', { requestId: 'o1' })
    expect(w.streams.map((made) => made.cancelled)).toEqual([true, false, false])
    for (const frame of frames.slice(1)) expect(await next(w, frame, 'o1')).toEqual({ done: false, value: 1 })
  })

  it('lets two frames hold a call under one id at once', async () => {
    const w = world()
    const running = [frameFor(APP), frameFor(APP), frameFor(OTHER)].map(async (frame) => await send(w, frame, 'use.call', HEIGHT, 'c1'))
    await tick()
    expect(w.calls).toHaveLength(3)
    for (const [index, call] of w.calls.entries()) call.answer(index)
    expect((await Promise.all(running)).map((response) => (response as { result?: unknown }).result)).toEqual([0, 1, 2])
  })
})

describe('a refused id is counted', () => {
  it('by the method of the refused request, once for each, and never by the id', async () => {
    const w = world()
    const frame = frameFor(APP)
    await send(w, frame, 'use.stream', STREAM, 'secret-id-1')
    const call = send(w, frame, 'use.call', HEIGHT, 'secret-id-2')
    await tick()

    const refusals = [
      await send(w, frame, 'use.stream', STREAM, 'secret-id-1'),
      await send(w, frame, 'use.call', HEIGHT, 'secret-id-2'),
      await send(w, frame, 'use.call', HEIGHT, 'secret-id-1')
    ]
    expect(w.refused).toEqual(['use.stream', 'use.call', 'use.call'])
    for (const refusal of refusals) expect((refusal as { message: string }).message).not.toContain('secret-id')
    w.calls[0]?.answer(1)
    await call
  })

  it('and not for a request of another method, which holds no id of its own to open', async () => {
    const w = world()
    const frame = frameFor(APP)
    await send(w, frame, 'use.stream', STREAM, 'o1')
    expect(await send(w, frame, 'use.next', { requestId: 'o1' }, 'o1')).toMatchObject({ ok: true, result: { done: false, value: 1 } })
    expect(await send(w, frame, 'use.cancel', { requestId: 'zz' }, 'o1')).toMatchObject({ ok: true })
    expect(w.refused).toEqual([])
  })

  it('and not for a request that is only another request', async () => {
    const w = world()
    const frame = frameFor(APP)
    await send(w, frame, 'use.stream', STREAM, 'o1')
    await send(w, frame, 'use.next', { requestId: 'o1' })
    await send(w, frame, 'use.next', { requestId: 'o1' })
    await send(w, frame, 'use.cancel', { requestId: 'o1' })
    expect(w.refused).toEqual([])
  })
})

describe('the table of open streams', () => {
  it('never replaces a stream it holds: a second open under the id cancels the router\'s new stream and fails invalid', async () => {
    const w = world()
    const frame = frameFor(APP)
    const asker = { window: () => undefined, stillOn: () => true }
    const open = async (): Promise<undefined> => await openStream(w.broker, APP, 'o1', STREAM, w.ctx, new AbortController().signal, undefined, asker, frame.senderFrame)

    await open()
    await expect(open()).rejects.toMatchObject({ code: 'invalid' })
    expect(w.streams.map((made) => made.cancelled)).toEqual([false, true])
    expect(await next(w, frame, 'o1')).toEqual({ done: false, value: 1 })
  })
})
