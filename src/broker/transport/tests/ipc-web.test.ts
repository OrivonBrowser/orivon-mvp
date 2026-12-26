// web.openContext / web.evaluate / web.close's control-channel wiring
// (ADR-0019), split into its own sibling file rather than grown onto
// ./ipc.test.ts (752/800 lines already, the same reason ./ipc-net-lookup.
// test.ts exists as its own sibling instead of growing that file). Covers
// handleControlRequest's routing and payload validation only -- the
// authorisation, revocation, limits and timeout behaviour itself is
// ../../tests/web-capability.test.ts's job, against a real broker.

import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../broker-contracts.js'
import { handleControlRequest } from '../ipc.js'
import type { ControlEvent } from '../ipc.js'
import type { BrokerCall } from './ipc.test-helpers.js'
import { APP, envelope, frameFor, stubBroker } from './ipc.test-helpers.js'

describe('a web context and the page that opened it', () => {
  /** The page a call comes from, whose events the test fires. */
  const page = (getURL: () => string = () => `${APP}/`) => {
    const events = new EventEmitter()
    const { senderFrame, sender } = frameFor(APP)
    return { events, event: { senderFrame, sender: { ...sender, on: events.on.bind(events) as NonNullable<ControlEvent['sender']['on']>, getURL } } as ControlEvent }
  }
  const contexts = (open: () => Promise<{ id: string, origin: string }>, awaitClose: () => Promise<void> = async () => { await new Promise(() => {}) }) => {
    const closed: string[] = []
    return { closed, broker: stubBroker([], { webOpenContext: open, webClose: async (_origin, { id }) => { closed.push(id) }, webAwaitClose: awaitClose }) }
  }
  let made = 0
  const next = async () => ({ id: `ctx-${String(made += 1)}`, origin: 'https://example.com' })
  const open = async (broker: Broker, event: ControlEvent) => (await handleControlRequest(broker, event, envelope('web.openContext', { origin: 'https://example.com' })) as { result?: { id: string } }).result?.id

  it.each(['did-navigate', 'destroyed', 'render-process-gone'])('ends with it, on %s, while another page of the website still shows and keeps its own', async (gone) => {
    const { broker, closed } = contexts(next)
    const [first, second] = [page(), page()]
    const mine = [await open(broker, first.event), await open(broker, first.event)]
    await open(broker, second.event)
    expect(closed).toEqual([])
    first.events.emit(gone)
    expect(closed).toEqual(mine)
  })

  it('ends with it when a load that fails puts an error page in its place, and not when the load leaves it where it was', async () => {
    const { broker, closed } = contexts(next)
    let url = `${APP}/`
    const asking = page(() => url)
    const mine = await open(broker, asking.event)
    asking.events.emit('did-fail-provisional-load', {}, -3, '', 'https://gone.example/', true)
    asking.events.emit('did-fail-provisional-load', {}, -105, '', 'https://gone.example/', true)
    asking.events.emit('did-fail-provisional-load', {}, -105, '', url, false)
    expect(closed).toEqual([])
    url = 'https://gone.example/'
    asking.events.emit('did-fail-provisional-load', {}, -105, '', url, true)
    expect(closed).toEqual([mine])
  })

  it('is closed when the page went while it was being opened', async () => {
    let opened = (_context: { id: string, origin: string }): void => {}
    const { broker, closed } = contexts(async () => await new Promise((resolve) => { opened = resolve }))
    const asking = page()
    const answer = open(broker, asking.event)
    await vi.waitFor(() => { expect(asking.events.listenerCount('destroyed')).toBe(1) })
    asking.events.emit('destroyed')
    opened({ id: 'late', origin: 'https://example.com' })
    await answer
    expect(closed).toEqual(['late'])
  })

  it('is forgotten once it closed by itself, and a page that opens many is listened to once', async () => {
    const { broker, closed } = contexts(next, async () => {})
    const asking = page()
    for (let count = 0; count < 20; count += 1) await open(broker, asking.event)
    expect(asking.events.listenerCount('did-navigate')).toBe(1)
    asking.events.emit('did-navigate')
    expect(closed).toEqual([])
  })
})

describe('web.openContext', () => {
  it('dispatches to broker.web.openContext with the sender-frame origin and the context origin', async () => {
    const calls: BrokerCall[] = []
    const broker = stubBroker(calls, {
      webOpenContext: async () => ({ id: 'ctx-1', origin: 'https://example.com' })
    })

    const response = await handleControlRequest(broker, frameFor(APP), envelope('web.openContext', { origin: 'https://example.com' }))

    expect(response).toEqual({ id: 'req-1', ok: true, result: { id: 'ctx-1', origin: 'https://example.com' } })
    expect(calls).toEqual([{ method: 'web.openContext', origin: APP, args: { origin: 'https://example.com' } }, { method: 'web.awaitClose', origin: APP, args: { id: 'ctx-1' } }])
  })

  it('passes width/height through only when the caller actually sent them (exactOptionalPropertyTypes)', async () => {
    const calls: BrokerCall[] = []
    const broker = stubBroker(calls, {
      webOpenContext: async () => ({ id: 'ctx-1', origin: 'https://example.com' })
    })

    await handleControlRequest(broker, frameFor(APP), envelope('web.openContext', { origin: 'https://example.com', width: 800, height: 600 }))

    expect(calls).toEqual([{ method: 'web.openContext', origin: APP, args: { origin: 'https://example.com', width: 800, height: 600 } }, { method: 'web.awaitClose', origin: APP, args: { id: 'ctx-1' } }])
  })

  it('rejects a payload missing origin as invalid, without reaching the broker', async () => {
    const calls: BrokerCall[] = []
    const response = await handleControlRequest(stubBroker(calls), frameFor(APP), envelope('web.openContext', {}))

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'invalid', message: expect.any(String) })
    expect(calls).toEqual([])
  })

  it('rejects a non-string origin as invalid, without reaching the broker', async () => {
    const calls: BrokerCall[] = []
    const response = await handleControlRequest(stubBroker(calls), frameFor(APP), envelope('web.openContext', { origin: 42 }))

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'invalid', message: expect.any(String) })
    expect(calls).toEqual([])
  })

  it('rejects a non-numeric width as invalid, without reaching the broker', async () => {
    const calls: BrokerCall[] = []
    const response = await handleControlRequest(
      stubBroker(calls), frameFor(APP), envelope('web.openContext', { origin: 'https://example.com', width: 'wide' })
    )

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'invalid', message: expect.any(String) })
    expect(calls).toEqual([])
  })

  // The two ways a denial must be indistinguishable to the caller (ADR-0019,
  // item 6 of the spec): whichever one broker.web.openContext threw, it
  // crosses the wire as the same closed enum, with no platformCode -- proven
  // at the broker level (web-capability.test.ts); this proves the transport
  // does not add one back in on the way through.
  it('crosses a broker denial as the closed enum, with no platformCode', async () => {
    const calls: BrokerCall[] = []
    const broker = stubBroker(calls, {
      webOpenContext: async () => { throw Object.assign(new Error('web.context is not granted to this origin for the requested context origin'), { code: 'denied' }) }
    })

    const response = await handleControlRequest(broker, frameFor(APP), envelope('web.openContext', { origin: 'https://example.com' }))

    expect(response).toEqual({
      id: 'req-1',
      ok: false,
      code: 'denied',
      message: 'web.context is not granted to this origin for the requested context origin'
    })
    expect(response).not.toHaveProperty('platformCode')
  })
})

describe('web.evaluate', () => {
  it('dispatches to broker.web.evaluate with the sender-frame origin, the handle id and the script', async () => {
    const calls: BrokerCall[] = []
    const broker = stubBroker(calls, { webEvaluate: async () => 'https://example.com' })

    const response = await handleControlRequest(broker, frameFor(APP), envelope('web.evaluate', { id: 'ctx-1', script: 'location.origin' }))

    expect(response).toEqual({ id: 'req-1', ok: true, result: 'https://example.com' })
    expect(calls).toEqual([{ method: 'web.evaluate', origin: APP, args: { id: 'ctx-1', script: 'location.origin' } }])
  })

  it('rejects a payload missing script as invalid, without reaching the broker', async () => {
    const calls: BrokerCall[] = []
    const response = await handleControlRequest(stubBroker(calls), frameFor(APP), envelope('web.evaluate', { id: 'ctx-1' }))

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'invalid', message: expect.any(String) })
    expect(calls).toEqual([])
  })

  it('rejects a payload missing id as invalid, without reaching the broker', async () => {
    const calls: BrokerCall[] = []
    const response = await handleControlRequest(stubBroker(calls), frameFor(APP), envelope('web.evaluate', { script: '1' }))

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'invalid', message: expect.any(String) })
    expect(calls).toEqual([])
  })

  it('passes a per-call timeoutMs through to the broker, which enforces it', async () => {
    const calls: BrokerCall[] = []
    const broker = stubBroker(calls, { webEvaluate: async () => null })

    await handleControlRequest(broker, frameFor(APP), envelope('web.evaluate', { id: 'ctx-1', script: '1', timeoutMs: 500 }))

    expect(calls).toEqual([{ method: 'web.evaluate', origin: APP, args: { id: 'ctx-1', script: '1', timeoutMs: 500 } }])
  })

  it('rejects a timeoutMs that is not a number as invalid, without reaching the broker', async () => {
    const calls: BrokerCall[] = []
    const response = await handleControlRequest(stubBroker(calls), frameFor(APP), envelope('web.evaluate', { id: 'ctx-1', script: '1', timeoutMs: '500' }))

    expect(response).toMatchObject({ ok: false, code: 'invalid' })
    expect(calls).toEqual([])
  })
})

describe('web.close', () => {
  it('dispatches to broker.web.close with the sender-frame origin and the handle id, replying with no result', async () => {
    const calls: BrokerCall[] = []
    const broker = stubBroker(calls, { webClose: async () => {} })

    const response = await handleControlRequest(broker, frameFor(APP), envelope('web.close', { id: 'ctx-1' }))

    expect(response).toEqual({ id: 'req-1', ok: true, result: undefined })
    expect(calls).toEqual([{ method: 'web.close', origin: APP, args: { id: 'ctx-1' } }])
  })

  it('rejects a payload missing id as invalid, without reaching the broker', async () => {
    const calls: BrokerCall[] = []
    const response = await handleControlRequest(stubBroker(calls), frameFor(APP), envelope('web.close', {}))

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'invalid', message: expect.any(String) })
    expect(calls).toEqual([])
  })
})

describe('web.awaitClose (the live-push seam WebContext.closed needs -- see web-context-contracts.ts)', () => {
  it('dispatches to broker.web.awaitClose with the sender-frame origin and the handle id, replying with no result once it resolves', async () => {
    const calls: BrokerCall[] = []
    const broker = stubBroker(calls, { webAwaitClose: async () => {} })

    const response = await handleControlRequest(broker, frameFor(APP), envelope('web.awaitClose', { id: 'ctx-1' }))

    expect(response).toEqual({ id: 'req-1', ok: true, result: undefined })
    expect(calls).toEqual([{ method: 'web.awaitClose', origin: APP, args: { id: 'ctx-1' } }])
  })

  it('rejects a payload missing id as invalid, without reaching the broker', async () => {
    const calls: BrokerCall[] = []
    const response = await handleControlRequest(stubBroker(calls), frameFor(APP), envelope('web.awaitClose', {}))

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'invalid', message: expect.any(String) })
    expect(calls).toEqual([])
  })

  it('crosses a broker revoked rejection as the closed enum', async () => {
    const calls: BrokerCall[] = []
    const broker = stubBroker(calls, {
      webAwaitClose: async () => { throw Object.assign(new Error('the grant authorising this context was withdrawn'), { code: 'revoked' }) }
    })

    const response = await handleControlRequest(broker, frameFor(APP), envelope('web.awaitClose', { id: 'ctx-1' }))

    expect(response).toEqual({
      id: 'req-1', ok: false, code: 'revoked', message: 'the grant authorising this context was withdrawn'
    })
  })
})
