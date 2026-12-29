// use.stream, use.next and use.cancel for a function that streams its result: the router's stream held for the frame that opened it and read
// only when the page asks, the broker (never the page) deciding who asked and for how long, a revoked grant ending the stream denied, a page
// that left ending it, and the slot a stream holds among the calls in flight until it ends. The router is a double that honours the signal.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import type { RequestEnvelope } from '../../../contracts/ipc.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { streamModuleJson } from '../../../standards/tests/module-fixture.js'
import { fail } from '../../errors.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { RoutedStream, UseCall, UseCtx } from '../../use-contracts.js'
import { handleControlRequest } from '../ipc.js'
import { APP, OTHER, fakePortPair, fakeTransport, frameFor, stubBroker } from './ipc.test-helpers.js'

const NET = 'BTC_NET_0_1'
const STREAM = { code: NET, fn: 'watchBlocks', args: [1] }

/** What a router double hands out: its stream reads `script` in order, and `ended` says how it ended. */
interface Scripted { readonly stream: RoutedStream, readonly signal: AbortSignal, readonly cancelled: () => boolean, readonly reads: () => number }

function scripted (signal: AbortSignal, script: ReadonlyArray<{ readonly done: boolean, readonly value: unknown } | Error>): Scripted {
  let index = 0
  let reads = 0
  let cancelled = false
  const denied = (): Error => fail((signal.reason as { code?: string } | undefined)?.code === 'denied' ? 'denied' : 'closed', 'the stream ended')
  const stream: RoutedStream = {
    next: async () => {
      reads += 1
      if (cancelled) return { done: true, value: undefined }
      if (signal.aborted) throw denied()
      const step = script[index++]
      if (step === undefined) return { done: true, value: undefined }
      if (step instanceof Error) throw step
      return step
    },
    cancel: () => { cancelled = true }
  }
  return { stream, signal, cancelled: () => cancelled, reads: () => reads }
}

function world () {
  const ledger = new CodeGrantLedger({ now: Date.now })
  const registry = createStandardRegistry([streamModuleJson() as StandardModule])
  const real = createUseCapability({ ledger, standards: registry, now: Date.now, canonical: (origin) => origin })
  const broker = stubBroker([], { use: real })
  const transport = fakeTransport(fakePortPair().pair)
  real.grant(APP, real.plan(APP, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] })
  const opened: Scripted[] = []
  const calls: UseCall[] = []
  let script: ReadonlyArray<{ readonly done: boolean, readonly value: unknown } | Error> = [{ done: false, value: 1 }, { done: false, value: 2 }, { done: true, value: { sent: 2 } }]
  const ctx: UseCtx & { requestGrant: undefined } = {
    requestGrant: undefined,
    standards: {
      useRouter: {
        hasProvider: () => true,
        call: async () => 1,
        stream: async (call, signal) => {
          calls.push(call)
          const made = scripted(signal, script)
          opened.push(made)
          return made.stream
        }
      }
    }
  }
  return { ledger, real, broker, transport, ctx, opened, calls, script: (next: typeof script) => { script = next } }
}

type World = ReturnType<typeof world>
let nextId = 0
const send = async (w: World, frame: ReturnType<typeof frameFor>, method: string, payload: unknown, id = `s${++nextId}`, ctx: UseCtx & { requestGrant: undefined } = w.ctx) =>
  await handleControlRequest(w.broker, frame, { id, method, payload, timeoutMs: 5_000 } satisfies RequestEnvelope<unknown>, w.transport, undefined, ctx)
const tick = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

describe('use.stream and use.next', () => {
  it('opens the stream for the frame, reads it one item at a time in order, then gives the final value', async () => {
    const w = world()
    const frame = frameFor(APP)
    expect(await send(w, frame, 'use.stream', STREAM, 'o1')).toMatchObject({ ok: true })
    expect(w.opened[0]?.reads()).toBe(0)
    const first = await send(w, frame, 'use.next', { requestId: 'o1' })
    const second = await send(w, frame, 'use.next', { requestId: 'o1' })
    const last = await send(w, frame, 'use.next', { requestId: 'o1' })
    const after = await send(w, frame, 'use.next', { requestId: 'o1' })
    expect([first, second, last].map((r) => (r as { result: unknown }).result)).toEqual([{ done: false, value: 1 }, { done: false, value: 2 }, { done: true, value: { sent: 2 } }])
    expect(after, 'once the final value was read the stream is gone, and a read of it is not a second final value').toMatchObject({ ok: false, code: 'closed' })
    expect(w.opened[0]?.reads()).toBe(3)
  })

  it('sets the caller, the depth and the page itself, and never takes them from the payload', async () => {
    const w = world()
    await send(w, frameFor(APP), 'use.stream', { ...STREAM, caller: 'internal:browser', depth: 9 })
    expect(w.calls).toEqual([])
    await send(w, frameFor(APP), 'use.stream', STREAM)
    expect(w.calls[0]).toMatchObject({ caller: APP, depth: 1, code: NET, fn: 'watchBlocks', args: [1] })
    expect(typeof w.calls[0]?.page?.stillOn).toBe('function')
  })

  it('refuses what a call refuses: a group not granted is denied, a wrong argument invalid, and neither reaches the router', async () => {
    const w = world()
    expect(await send(w, frameFor(OTHER), 'use.stream', STREAM)).toMatchObject({ ok: false, code: 'denied' })
    expect(await send(w, frameFor(APP), 'use.stream', { ...STREAM, args: ['x'] })).toMatchObject({ ok: false, code: 'invalid' })
    expect(await send(w, frameFor(APP), 'use.stream', { ...STREAM, fn: 'broadcastTransaction' })).toMatchObject({ ok: false, code: 'denied' })
    expect(w.calls).toEqual([])
  })

  it('is unavailable when the router carries no streams, and keeps no slot', async () => {
    const w = world()
    const router = { hasProvider: () => true, call: async () => 1 }
    const ctx: UseCtx & { requestGrant: undefined } = { requestGrant: undefined, standards: { useRouter: router } }
    for (let attempt = 0; attempt <= USE_LIMITS.inFlightPerCode; attempt++) {
      expect(await send(w, frameFor(APP), 'use.stream', STREAM, undefined, ctx)).toMatchObject({ ok: false, code: 'unavailable' })
    }
  })

  it('rejects with the failure that ended the stream, once, and then the stream is closed', async () => {
    const w = world()
    w.script([{ done: false, value: 1 }, fail('invalid', 'an item broke its shape')])
    const frame = frameFor(APP)
    await send(w, frame, 'use.stream', STREAM, 'o1')
    expect(await send(w, frame, 'use.next', { requestId: 'o1' })).toMatchObject({ ok: true, result: { done: false, value: 1 } })
    expect(await send(w, frame, 'use.next', { requestId: 'o1' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(await send(w, frame, 'use.next', { requestId: 'o1' })).toMatchObject({ ok: false, code: 'closed' })
  })

  it('tells a frame that never opened a stream that it is closed, and a stranger the same: ids mean nothing across frames and origins', async () => {
    const w = world()
    const owner = frameFor(APP)
    await send(w, owner, 'use.stream', STREAM, 'o1')
    for (const stranger of [frameFor(APP), frameFor(OTHER)]) {
      expect(await send(w, stranger, 'use.next', { requestId: 'o1' })).toMatchObject({ ok: false, code: 'closed' })
      await send(w, stranger, 'use.cancel', { requestId: 'o1' })
    }
    expect(w.opened[0]?.cancelled()).toBe(false)
    expect(w.opened[0]?.reads()).toBe(0)
    expect(await send(w, owner, 'use.next', { requestId: 'o1' })).toMatchObject({ ok: true, result: { done: false, value: 1 } })
  })

  it('rejects a use.next that does not name a request', async () => {
    const w = world()
    expect(await send(w, frameFor(APP), 'use.next', {})).toMatchObject({ ok: false, code: 'invalid' })
    expect(await send(w, frameFor(APP), 'use.next', { requestId: 3 })).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('a stream as a call in flight', () => {
  it('holds one place among the calls in flight until it ends, however it ends', async () => {
    const w = world()
    const frame = frameFor(APP)
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) expect(await send(w, frame, 'use.stream', STREAM, `o${index}`)).toMatchObject({ ok: true })
    expect(await send(w, frame, 'use.stream', STREAM, 'over')).toMatchObject({ ok: false, code: 'limit' })

    await send(w, frame, 'use.cancel', { requestId: 'o0' })
    expect(await send(w, frame, 'use.stream', STREAM, 'o-again')).toMatchObject({ ok: true })
    expect(await send(w, frame, 'use.stream', STREAM, 'over2')).toMatchObject({ ok: false, code: 'limit' })

    for (let step = 0; step < 3; step++) await send(w, frame, 'use.next', { requestId: 'o1' })
    expect(await send(w, frame, 'use.stream', STREAM, 'o-last')).toMatchObject({ ok: true })
  })

  it('frees its place when a read fails', async () => {
    const w = world()
    w.script([fail('unavailable', 'the provider is gone')])
    const frame = frameFor(APP)
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) await send(w, frame, 'use.stream', STREAM, `o${index}`)
    await send(w, frame, 'use.next', { requestId: 'o0' })
    expect(await send(w, frame, 'use.stream', STREAM, 'fresh')).toMatchObject({ ok: true })
  })
})

describe('use.cancel of a stream', () => {
  it('cancels the router\'s stream, and a read of it is closed', async () => {
    const w = world()
    const frame = frameFor(APP)
    await send(w, frame, 'use.stream', STREAM, 'o1')
    expect(await send(w, frame, 'use.cancel', { requestId: 'o1' })).toMatchObject({ ok: true })
    expect(w.opened[0]?.cancelled()).toBe(true)
    expect(await send(w, frame, 'use.next', { requestId: 'o1' })).toMatchObject({ ok: false, code: 'closed' })
  })

  it('withdraws a stream that is still waiting for its first item: the router is told the asker left, and the open answers closed', async () => {
    const w = world()
    let signal: AbortSignal | undefined
    const ctx: UseCtx & { requestGrant: undefined } = { requestGrant: undefined, standards: { useRouter: { hasProvider: () => true, call: async () => 1, stream: async (_call, stop) => { signal = stop; return await new Promise<RoutedStream>((_resolve, reject) => { stop.addEventListener('abort', () => { reject(fail('closed', 'left')) }) }) } } } }
    const frame = frameFor(APP)
    const opening = send(w, frame, 'use.stream', STREAM, 'o1', ctx)
    await tick()
    await send(w, frame, 'use.cancel', { requestId: 'o1' })
    expect(await opening).toMatchObject({ ok: false, code: 'closed' })
    expect(signal?.aborted).toBe(true)
  })
})

describe('a grant taken back mid-stream', () => {
  it('ends the stream denied: the router is told with a denied reason and the next read rejects denied', async () => {
    const w = world()
    const frame = frameFor(APP)
    await send(w, frame, 'use.stream', STREAM, 'o1')
    await send(w, frame, 'use.next', { requestId: 'o1' })
    w.real.revoke(APP, NET, 'read')
    expect(w.opened[0]?.signal.aborted).toBe(true)
    expect((w.opened[0]?.signal.reason as { code?: string }).code).toBe('denied')
    expect(await send(w, frame, 'use.next', { requestId: 'o1' })).toMatchObject({ ok: false, code: 'denied' })
  })

  it('gives no item the router had ready once the grant is gone', async () => {
    const w = world()
    const frame = frameFor(APP)
    await send(w, frame, 'use.stream', STREAM, 'o1')
    w.real.revoke(APP, NET, 'read')
    expect(await send(w, frame, 'use.next', { requestId: 'o1' })).toMatchObject({ ok: false, code: 'denied' })
  })

  it('frees the place at once, though the page reads nothing more', async () => {
    const w = world()
    const frame = frameFor(APP)
    for (let index = 0; index < USE_LIMITS.inFlightPerCode; index++) await send(w, frame, 'use.stream', STREAM, `o${index}`)
    w.real.revoke(APP, NET, 'read')
    w.real.grant(APP, w.real.plan(APP, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] })
    expect(await send(w, frame, 'use.stream', STREAM, 'fresh')).toMatchObject({ ok: true })
  })
})

describe('a page that leaves', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('ends its streams: the router is cancelled and the place is freed, with no read of the page', async () => {
    const w = world()
    let gone = false
    const frame = frameFor(APP)
    ;(frame.sender as { isDestroyed: () => boolean }).isDestroyed = () => gone
    await send(w, frame, 'use.stream', STREAM, 'o1')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(w.opened[0]?.cancelled()).toBe(false)
    gone = true
    await vi.advanceTimersByTimeAsync(20_000)
    expect(w.opened[0]?.cancelled()).toBe(true)
  })

  it('ends a stream the page never reads at the longest a stream may run', async () => {
    const w = world()
    await send(w, frameFor(APP), 'use.stream', STREAM, 'o1')
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxStreamMs + 20_000)
    expect(w.opened[0]?.cancelled()).toBe(true)
  })
})
