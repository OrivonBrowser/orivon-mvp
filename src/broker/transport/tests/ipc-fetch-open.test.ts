// fetch.open (dispatch/fetch.ts): the order the checks run in, what a read is handed, and how its body travels. Against a
// real broker, so the grant, the count of open reads and the revocation cascade are the real ones; the reader behind
// `ctx.pageFetch` is a double the test steers.

import { describe, expect, it, vi } from 'vitest'
import { LIMITS } from '../../../contracts/index.js'
import { PORT_CHANNEL } from '../../../main/channels.js'
import type { Broker } from '../../broker-contracts.js'
import { createBroker } from '../../index.js'
import { fail } from '../../errors.js'
import { baseDeps, manifestWith } from '../../tests/index.test-helpers.js'
import type { PageFetch, PageFetchHead, PageFetchRequest, PageFetchResult } from '../control-ctx.js'
import { handleControlRequest } from '../ipc.js'
import type { ControlEvent } from '../ipc.js'
import type { BrokerCall } from './ipc.test-helpers.js'
import { APP, OTHER, envelope, fakeMultiTransport, frameFor, stubBroker } from './ipc.test-helpers.js'
import { leavingPage } from './page-sender.js'

const HEAD: PageFetchHead = { status: 200, statusText: 'OK', headers: [['content-type', 'text/plain']], url: 'https://example.com/', redirected: false, checked: false }
const CHUNK = new Uint8Array(1024).fill(7)

/** The spy that stands for the sending frame's `postMessage`. */
function posted (event: ControlEvent): ReturnType<typeof vi.fn> {
  return (event.senderFrame as unknown as { postMessage: ReturnType<typeof vi.fn> }).postMessage
}

/** The frame of a real tab: the sender carries its web contents id, and its top frame is the page itself. */
function pageEvent (origin: string = APP, id = 7): ControlEvent {
  const event = frameFor(origin)
  return { senderFrame: event.senderFrame, sender: { ...event.sender, id } }
}

/** A body the test feeds and ends or breaks itself. */
function liveBody (): { body: ReadableStream<Uint8Array>, push: (chunk: Uint8Array) => void, end: () => void, error: (error: unknown) => void } {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start (c) { controller = c } })
  return { body, push: (chunk) => { controller.enqueue(chunk) }, end: () => { controller.close() }, error: (error) => { controller.error(error) } }
}

/** A read that answers at once with `body`, and records what it was asked and whether it was aborted. */
function answering (body: ReadableStream<Uint8Array> | null, head: PageFetchHead = HEAD): { pageFetch: PageFetch, asked: PageFetchRequest[], abort: ReturnType<typeof vi.fn> } {
  const asked: PageFetchRequest[] = []
  const abort = vi.fn()
  const pageFetch: PageFetch = async (request) => {
    asked.push(request)
    return { head, body, abort }
  }
  return { pageFetch, asked, abort }
}

/** A read whose head never arrives until its signal ends it, as the real one's does. */
function pending (): { pageFetch: PageFetch, asked: PageFetchRequest[] } {
  const asked: PageFetchRequest[] = []
  const pageFetch: PageFetch = async (request) => {
    asked.push(request)
    return await new Promise<PageFetchResult>((_resolve, reject) => {
      request.signal.addEventListener('abort', () => { reject(fail('closed', 'ended')) }, { once: true })
    })
  }
  return { pageFetch, asked }
}

async function brokerWithGrant (): Promise<{ broker: Broker, grantId: string }> {
  const broker = createBroker(baseDeps())
  await broker.registerApp(APP, manifestWith({ fetch: {} }))
  const grant = await broker.grant(APP, 'fetch', [])
  return { broker, grantId: grant.id }
}

function ask (broker: Broker, event: ControlEvent, transport: ReturnType<typeof fakeMultiTransport>, pageFetch: PageFetch | undefined, payload: unknown = { input: 'example.com' }, id = 'req-1', timeoutMs = 5_000) {
  return handleControlRequest(broker, event, { ...envelope('fetch.open', payload, timeoutMs), id }, transport, undefined, { requestGrant: undefined, pageFetch })
}

const settle = async (): Promise<void> => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => { setTimeout(resolve, 0) }) }

/** How many more reads the origin may open: the places it holds are counted by trying to take every one. */
async function placesLeft (broker: Broker): Promise<number> {
  const taken = []
  try {
    for (let i = 0; i < LIMITS.concurrentFetches + 1; i += 1) taken.push(broker.fetch.acquire(APP))
  } catch { /* the limit */ }
  const left = taken.length
  for (const slot of taken) slot.release()
  return left
}

describe('fetch.open: what a page is answered', () => {
  it('answers the head at once and hands the body over a port the sending frame receives', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const live = liveBody()
    const { pageFetch } = answering(live.body)
    const event = pageEvent()

    const response = await ask(broker, event, transport, pageFetch)

    expect(response).toMatchObject({ id: 'req-1', ok: true })
    const descriptor = (response as { result: { id: string } }).result
    expect(descriptor).toEqual({ id: expect.any(String), status: 200, statusText: 'OK', headers: [['content-type', 'text/plain']], url: 'https://example.com/', redirected: false, checked: false, hasBody: true })
    expect(posted(event)).toHaveBeenCalledWith(PORT_CHANNEL, { handleId: descriptor.id }, [transport.pairs[0]?.pair.port2])
    live.push(CHUNK)
    await settle()
    expect(transport.pairs[0]?.port1.sent).toEqual([{ kind: 'data', handleId: descriptor.id, chunk: CHUNK }])
  })

  it('ends the body and frees the place when the read ends, and closes the port after the end message', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const live = liveBody()
    const { pageFetch, abort } = answering(live.body)
    const response = await ask(broker, pageEvent(), transport, pageFetch)
    const id = (response as { result: { id: string } }).result.id
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches - 1)

    live.end()
    await settle()

    const port = transport.pairs[0]?.port1
    expect(port?.sent).toEqual([{ kind: 'end', handleId: id }])
    expect(port?.isClosed()).toBe(true)
    expect(abort).toHaveBeenCalled()
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })

  it('sends no more than the window ahead of what the page took, and more once it reports bytes consumed', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const live = liveBody()
    const response = await ask(broker, pageEvent(), transport, answering(live.body).pageFetch)
    const id = (response as { result: { id: string } }).result.id
    const port = transport.pairs[0]?.port1
    const big = new Uint8Array(LIMITS.readWindowBytes / 4)
    for (let i = 0; i < 6; i += 1) live.push(big)
    await settle()

    expect(port?.sent.filter((m) => (m as { kind: string }).kind === 'data')).toHaveLength(4)

    port?.emit({ kind: 'credit', handleId: id, bytesConsumed: big.byteLength })
    await settle()

    expect(port?.sent.filter((m) => (m as { kind: string }).kind === 'data')).toHaveLength(5)
  })

  it('ignores a credit message that names another handle, a write, or anything else the page might send', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const live = liveBody()
    await ask(broker, pageEvent(), transport, answering(live.body).pageFetch)
    const port = transport.pairs[0]?.port1
    const big = new Uint8Array(LIMITS.readWindowBytes / 4)
    for (let i = 0; i < 6; i += 1) live.push(big)
    await settle()

    port?.emit({ kind: 'credit', handleId: 'another', bytesConsumed: LIMITS.readWindowBytes })
    port?.emit({ kind: 'write', handleId: 'another', chunk: new Uint8Array(4) })
    port?.emit({ kind: 'write-end' })
    port?.emit('nonsense')
    port?.emit(null)
    await settle()

    expect(port?.sent.filter((m) => (m as { kind: string }).kind === 'data')).toHaveLength(4)
  })

  it('answers a read with no body without a port or an id, and frees the place', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const event = pageEvent()

    const response = await ask(broker, event, transport, answering(null, { ...HEAD, status: 204, statusText: 'No Content' }).pageFetch)

    expect(response).toEqual({ id: 'req-1', ok: true, result: { status: 204, statusText: 'No Content', headers: [['content-type', 'text/plain']], url: 'https://example.com/', redirected: false, checked: false, hasBody: false } })
    expect(transport.pairs).toHaveLength(0)
    expect(posted(event)).not.toHaveBeenCalled()
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })

  it('does not answer a read with no body to a page whose grant was withdrawn as the head arrived', async () => {
    const calls: BrokerCall[] = []
    let checks = 0
    const slot = { attach: vi.fn(), release: vi.fn(), run: async <T>(work: (signal: AbortSignal) => Promise<T>) => await work(new AbortController().signal) }
    const broker = stubBroker(calls, {
      fetchRequireFetchGrant: () => { checks += 1; if (checks > 1) throw fail('denied', 'not granted') },
      fetchAcquire: () => slot
    })

    const response = await ask(broker, pageEvent(), fakeMultiTransport(), answering(null).pageFetch)

    expect(response).toMatchObject({ ok: false, code: 'denied' })
    expect(slot.release).toHaveBeenCalled()
  })

  it('carries the reader\'s refusal to the page unchanged, with its code and its platform code, and frees the place', async () => {
    const { broker } = await brokerWithGrant()
    const refuse = async (): Promise<PageFetchResult> => { throw fail('unreachable', 'could not connect', undefined, 'ERR_CONNECTION_REFUSED') }
    const response = await ask(broker, pageEvent(), fakeMultiTransport(), refuse)

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'unreachable', message: expect.any(String), platformCode: 'ERR_CONNECTION_REFUSED' })
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })
})

describe('fetch.open: the order of the checks', () => {
  it('refuses denied with no grant, before the reader is asked and before a place is taken', async () => {
    const calls: BrokerCall[] = []
    const { pageFetch, asked } = answering(null)
    const broker = stubBroker(calls, { fetchRequireFetchGrant: () => { throw fail('denied', 'not granted') } })

    const response = await ask(broker, pageEvent(), fakeMultiTransport(), pageFetch)

    expect(response).toMatchObject({ ok: false, code: 'denied' })
    expect(response).not.toHaveProperty('platformCode')
    expect(calls.map((call) => call.method)).toEqual(['fetch.requireFetchGrant'])
    expect(asked).toHaveLength(0)
  })

  it('refuses denied for an origin that holds no grant, on a real broker, and reads nothing', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ fetch: {} }))
    const { pageFetch, asked } = answering(null)

    expect(await ask(broker, pageEvent(), fakeMultiTransport(), pageFetch)).toMatchObject({ ok: false, code: 'denied' })
    expect(asked).toHaveLength(0)
  })

  it('refuses a payload that is not the one shape as invalid, before the grant is read and the reader asked', async () => {
    const calls: BrokerCall[] = []
    const { pageFetch, asked } = answering(null)
    const broker = stubBroker(calls, { fetchRequireFetchGrant: () => {}, fetchAcquire: () => { throw new Error('a place was taken') } })
    for (const payload of [null, 'a.eth', {}, { input: 3 }, { input: 'a'.repeat(2049) }, { input: 'a.eth', method: 'POST' }, { input: 'a.eth', range: 'bytes=0-1,4-5' }, { input: 'a.eth', range: 5 }]) {
      const response = await ask(broker, pageEvent(), fakeMultiTransport(), pageFetch, payload)
      expect({ payload: JSON.stringify(payload), code: (response as { code?: string }).code }).toEqual({ payload: JSON.stringify(payload), code: 'invalid' })
    }

    const none = await handleControlRequest(broker, pageEvent(), envelope('fetch.open', undefined), fakeMultiTransport(), undefined, { requestGrant: undefined, pageFetch })
    expect(none).toMatchObject({ ok: false, code: 'invalid' })

    expect(calls).toEqual([])
    expect(asked).toHaveLength(0)
  })

  it('refuses limit past the places an origin may hold, without asking the reader, and counts per origin', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const { pageFetch, asked } = pending()
    const open = Array.from({ length: LIMITS.concurrentFetches }, (_, i) => ask(broker, pageEvent(), transport, pageFetch, { input: 'example.com' }, `open-${String(i)}`, 60_000))
    await settle()
    expect(asked).toHaveLength(LIMITS.concurrentFetches)

    const refused = await ask(broker, pageEvent(), transport, pageFetch, { input: 'example.com' }, 'one-more')

    expect(refused).toMatchObject({ ok: false, code: 'limit' })
    expect(asked).toHaveLength(LIMITS.concurrentFetches)
    for (const request of asked) expect(request.origin).toBe(APP)
    void open
  })

  it('is a wiring fault, and takes no place, when the shell has published no reader, no transport or the sender has no id', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const noId = frameFor(APP)

    expect(await ask(broker, pageEvent(), transport, undefined)).toMatchObject({ ok: false, code: 'internal' })
    expect(await handleControlRequest(broker, pageEvent(), envelope('fetch.open', { input: 'a.eth' }), undefined, undefined, { requestGrant: undefined, pageFetch: answering(null).pageFetch })).toMatchObject({ ok: false, code: 'internal' })
    expect(await ask(broker, noId, transport, answering(null).pageFetch)).toMatchObject({ ok: false, code: 'internal' })
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })

  it('says denied, not internal, to a page without the grant even when no reader is published', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ fetch: {} }))

    expect(await ask(broker, pageEvent(), fakeMultiTransport(), undefined)).toMatchObject({ ok: false, code: 'denied' })
  })
})

describe('fetch.open: who is asking', () => {
  it('reads as the origin, the tab and the top frame of the sending frame, and never as the payload says', async () => {
    const { broker } = await brokerWithGrant()
    const { pageFetch, asked } = answering(null)
    const forged = { input: 'example.com', method: 'HEAD', range: 'bytes=0-9', origin: OTHER, senderId: 99, topUrl: `${OTHER}/`, signal: 'x', url: 'https://evil.example/' }

    await ask(broker, pageEvent(APP, 7), fakeMultiTransport(), pageFetch, forged)

    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ origin: APP, senderId: 7, topUrl: `${APP}/index.html`, input: 'example.com', method: 'HEAD', range: 'bytes=0-9' })
    expect(Object.keys(asked[0] as object).sort()).toEqual(['input', 'method', 'origin', 'range', 'senderId', 'signal', 'topUrl'])
  })

  it('leaves out the method and the range a page did not send, and the top frame it has none of', async () => {
    const { broker } = await brokerWithGrant()
    const { pageFetch, asked } = answering(null)
    const event = pageEvent()

    await ask(broker, { senderFrame: event.senderFrame, sender: { ...event.sender, mainFrame: null } }, fakeMultiTransport(), pageFetch)

    expect(Object.keys(asked[0] as object)).not.toContain('method')
    expect(Object.keys(asked[0] as object)).not.toContain('range')
    expect(asked[0]?.topUrl).toBeUndefined()
  })

  it('refuses a frame that is not a page under its origin, as the channel always does', async () => {
    const { broker } = await brokerWithGrant()
    const { pageFetch, asked } = answering(null)

    const response = await ask(broker, { senderFrame: null, sender: pageEvent().sender }, fakeMultiTransport(), pageFetch)

    expect(response).toMatchObject({ ok: false, code: 'denied' })
    expect(asked).toHaveLength(0)
  })

  it('hands no port to a frame that changed origin before it could be delivered, and stops the read', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const live = liveBody()
    const event = pageEvent()
    const abort = vi.fn()
    const moved = async (): Promise<PageFetchResult> => {
      const frame = event.senderFrame as { origin: string, url: string }
      frame.origin = OTHER
      frame.url = `${OTHER}/`
      return { head: HEAD, body: live.body, abort }
    }

    const response = await ask(broker, event, transport, moved)

    expect(response).toMatchObject({ ok: false, code: 'internal' })
    expect(posted(event)).not.toHaveBeenCalled()
    expect(abort).toHaveBeenCalled()
    expect(transport.pairs[0]?.port1.isClosed()).toBe(true)
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })

  it('stops the read and frees the place when the frame went away before its port could be delivered', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const event = pageEvent()
    posted(event).mockImplementation(() => { throw new Error('Render frame was disposed') })
    const { pageFetch, abort } = answering(liveBody().body)

    const response = await ask(broker, event, transport, pageFetch)

    expect(response).toMatchObject({ ok: false, code: 'internal' })
    expect(abort).toHaveBeenCalled()
    expect(transport.pairs[0]?.port1.isClosed()).toBe(true)
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })
})

describe('fetch.open: a read the page withdraws, or that outlasts its budget, before the head', () => {
  it('ends on net.cancel with closed, aborts the read and frees the place', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const { pageFetch, asked } = pending()
    const event = pageEvent()
    const open = ask(broker, event, transport, pageFetch, { input: 'example.com' }, 'r1', 60_000)
    await settle()

    const cancel = await handleControlRequest(broker, event, envelope('net.cancel', { requestId: 'r1' }), transport)

    expect(cancel).toMatchObject({ ok: true })
    expect(await open).toMatchObject({ id: 'r1', ok: false, code: 'closed' })
    expect(asked[0]?.signal.aborted).toBe(true)
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })

  it('cannot be cancelled by another frame of the same origin', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const { pageFetch, asked } = pending()
    void ask(broker, pageEvent(), transport, pageFetch, { input: 'example.com' }, 'r1', 60_000)
    await settle()

    await handleControlRequest(broker, pageEvent(), envelope('net.cancel', { requestId: 'r1' }), transport)
    await settle()

    expect(asked[0]?.signal.aborted).toBe(false)
  })

  it('answers timeout when the call outlasts its own budget, and aborts the read', async () => {
    const { broker } = await brokerWithGrant()
    const { pageFetch, asked } = pending()

    const response = await ask(broker, pageEvent(), fakeMultiTransport(), pageFetch, { input: 'example.com' }, 'slow', 20)
    await settle()

    expect(response).toMatchObject({ id: 'slow', ok: false, code: 'timeout' })
    expect(asked[0]?.signal.aborted).toBe(true)
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })

  it('answers revoked the moment the grant is withdrawn while the head is pending, aborts the read and frees the place', async () => {
    const { broker, grantId } = await brokerWithGrant()
    const { pageFetch, asked } = pending()
    const open = ask(broker, pageEvent(), fakeMultiTransport(), pageFetch, { input: 'example.com' }, 'r1', 60_000)
    await settle()

    await broker.revoke(APP, grantId)

    expect(await open).toMatchObject({ id: 'r1', ok: false, code: 'revoked' })
    expect(asked[0]?.signal.aborted).toBe(true)
    await broker.grant(APP, 'fetch', [])
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })

  it('stops a body the reader produced after the grant was already withdrawn, and answers revoked', async () => {
    const { broker, grantId } = await brokerWithGrant()
    const abort = vi.fn()
    const live = liveBody()
    let reply!: (result: PageFetchResult) => void
    const late: PageFetch = async () => await new Promise<PageFetchResult>((resolve) => { reply = resolve })
    const transport = fakeMultiTransport()
    const open = ask(broker, pageEvent(), transport, late, { input: 'example.com' }, 'r1', 60_000)
    await settle()

    await broker.revoke(APP, grantId)
    reply({ head: HEAD, body: live.body, abort })

    expect(await open).toMatchObject({ ok: false, code: 'revoked' })
    await settle()
    expect(abort).toHaveBeenCalled()
    expect(transport.pairs).toHaveLength(0)
  })
})

describe('fetch.open: a body in flight', () => {
  it('is stopped, and the place freed, when the page closes its side of the port', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const live = liveBody()
    const { pageFetch, abort } = answering(live.body)
    await ask(broker, pageEvent(), transport, pageFetch)
    const port = transport.pairs[0]?.port1
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches - 1)

    port?.simulateClose()
    await settle()

    expect(abort).toHaveBeenCalledTimes(1)
    expect(port?.isClosed()).toBe(true)
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
    // Nothing more is read for a page that left: the body was cancelled, so the source has nowhere to put a chunk.
    expect(() => { live.push(CHUNK) }).toThrow()
    expect(port?.sent).toEqual([])
  })

  it('ends with revoked when the grant is withdrawn while the body is open, aborts the read and frees the place', async () => {
    const { broker, grantId } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const { pageFetch, abort } = answering(liveBody().body)
    const response = await ask(broker, pageEvent(), transport, pageFetch)
    const id = (response as { result: { id: string } }).result.id

    await broker.revoke(APP, grantId)
    await settle()

    const port = transport.pairs[0]?.port1
    expect(port?.sent).toEqual([{ kind: 'end', handleId: id, code: 'revoked' }])
    expect(port?.isClosed()).toBe(true)
    expect(abort).toHaveBeenCalled()
  })

  it('ends only the bodies of the origin whose grant went, and each of them', async () => {
    const { broker, grantId } = await brokerWithGrant()
    await broker.registerApp(OTHER, manifestWith({ fetch: {} }))
    await broker.grant(OTHER, 'fetch', [])
    const transport = fakeMultiTransport()
    const mine = [answering(liveBody().body), answering(liveBody().body)]
    const theirs = answering(liveBody().body)
    for (const read of mine) await ask(broker, pageEvent(), transport, read.pageFetch, { input: 'example.com' }, `m-${String(transport.pairs.length)}`)
    await ask(broker, pageEvent(OTHER), transport, theirs.pageFetch)

    await broker.revoke(APP, grantId)
    await settle()

    expect(transport.pairs.map((pair) => pair.port1.isClosed())).toEqual([true, true, false])
    expect(mine[0]?.abort).toHaveBeenCalled()
    expect(mine[1]?.abort).toHaveBeenCalled()
    expect(theirs.abort).not.toHaveBeenCalled()
  })

  it('ends with closed when the origin\'s session ends', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const response = await ask(broker, pageEvent(), transport, answering(liveBody().body).pageFetch)
    const id = (response as { result: { id: string } }).result.id

    await broker.dropOrigin(APP)
    await settle()

    expect(transport.pairs[0]?.port1.sent).toEqual([{ kind: 'end', handleId: id, code: 'closed' }])
    expect(transport.pairs[0]?.port1.isClosed()).toBe(true)
  })

  it('ends with the code of the error the body failed with, and never adds the code as a platform code', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const live = liveBody()
    const response = await ask(broker, pageEvent(), transport, answering(live.body).pageFetch)
    const id = (response as { result: { id: string } }).result.id

    live.error(fail('timeout', 'the peer sent nothing'))
    await settle()

    expect(transport.pairs[0]?.port1.sent).toEqual([{ kind: 'end', handleId: id, code: 'timeout' }])
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })

  it('carries the platform code a body error has of its own, and nothing of a raw error', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const reset = liveBody()
    const raw = liveBody()
    const first = await ask(broker, pageEvent(), transport, answering(reset.body).pageFetch, { input: 'example.com' }, 'a')
    const second = await ask(broker, pageEvent(), transport, answering(raw.body).pageFetch, { input: 'example.com' }, 'b')

    reset.error(fail('reset', 'the peer reset', undefined, 'ERR_CONNECTION_RESET'))
    raw.error(Object.assign(new Error('read ECONNRESET at 10.0.0.1'), { code: 'ECONNRESET' }))
    await settle()

    expect(transport.pairs[0]?.port1.sent).toEqual([{ kind: 'end', handleId: (first as { result: { id: string } }).result.id, code: 'reset', platformCode: 'ERR_CONNECTION_RESET' }])
    expect(transport.pairs[1]?.port1.sent).toEqual([{ kind: 'end', handleId: (second as { result: { id: string } }).result.id, code: 'internal' }])
  })
})

describe('fetch.open: a page that leaves', () => {
  /** A tab that can reload, with the id the reader is asked with. */
  function reloadable () {
    const page = leavingPage(APP)
    Object.assign(page.tab, { id: 7 })
    return page
  }

  it('ends a read whose head is pending when the page reloads: the page is answered closed, the read is aborted and the place is freed', async () => {
    const { broker } = await brokerWithGrant()
    const { pageFetch, asked } = pending()
    const page = reloadable()
    const open = ask(broker, page.event, fakeMultiTransport(), pageFetch, { input: 'example.com' }, 'r1', 60_000)
    await settle()
    expect(asked[0]?.signal.aborted).toBe(false)

    page.navigate()

    expect(await open).toMatchObject({ id: 'r1', ok: false, code: 'closed' })
    await settle()
    expect(asked[0]?.signal.aborted).toBe(true)
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
  })

  it('ends a body that is streaming when the page reloads, whether or not its port is reported closed: the read is aborted, the port closed and the place freed', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const live = liveBody()
    const { pageFetch, abort } = answering(live.body)
    const page = reloadable()
    await ask(broker, page.event, transport, pageFetch)
    const port = transport.pairs[0]?.port1
    live.push(CHUNK)
    await settle()
    expect(abort).not.toHaveBeenCalled()
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches - 1)

    page.navigate()
    await settle()

    expect(abort).toHaveBeenCalledTimes(1)
    expect(port?.isClosed()).toBe(true)
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches)
    // The page that read it is gone: nothing more is sent to it.
    expect(port?.sent).toHaveLength(1)
  })

  it('keeps a body that streams through a hash change, which leaves the document where it is', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const { pageFetch, abort } = answering(liveBody().body)
    const page = reloadable()
    await ask(broker, page.event, transport, pageFetch)

    page.navigateInPage()
    await settle()

    expect(abort).not.toHaveBeenCalled()
    expect(transport.pairs[0]?.port1.isClosed()).toBe(false)
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches - 1)
  })

  it('keeps the body of a page that is still there when another tab reloads', async () => {
    const { broker } = await brokerWithGrant()
    const transport = fakeMultiTransport()
    const { pageFetch, abort } = answering(liveBody().body)
    await ask(broker, reloadable().event, transport, pageFetch)

    reloadable().navigate()
    await settle()

    expect(abort).not.toHaveBeenCalled()
    expect(await placesLeft(broker)).toBe(LIMITS.concurrentFetches - 1)
  })
})
