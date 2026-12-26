// The server of a row another integration brought, as the channel hands it to a document: the call carries its name and origin as data, the document asks for paths with `row-fetch`
// while the call is in flight, and the browser's one fetch answers each as data.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CallRow } from '../../../contracts/index.js'
import { ROW_FETCH } from '../../../integrations/host-protocol.js'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import type { InboundCall } from '../channel.js'
import { NET, SITE, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }
const fetched = (r: Rig): Array<Extract<ToIntegration, { type: 'row-fetched' }>> => r.sent.filter((message): message is Extract<ToIntegration, { type: 'row-fetched' }> => message.type === 'row-fetched')

type RowFetcher = NonNullable<CallRow['endpoint']>['fetch']

/** Asks the document for a call that serves a row with a server, and waits until it was sent. */
async function serving (r: Rig, fetch: RowFetcher, signal: AbortSignal = new AbortController().signal, row: CallRow | null = { id: 'https://reader.example#reader@mynet', endpoint: { name: 'Gateway Co', origin: 'https://gateway.example', fetch } }): Promise<{ id: number, settled: Promise<unknown> }> {
  const deadlineAt = Date.now() + 60_000
  const request: InboundCall = { code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal, serves: { caller: SITE, depth: 1, deadlineAt }, ...(row === null ? {} : { row }) }
  const settled = r.channel.call(request)
  settled.catch(() => {})
  await settle()
  return { id: callsOf(r.sent).at(-1)?.id ?? 0, settled }
}

const okFetch = (log: Array<{ path: string, init: unknown }> = []): RowFetcher => async (path, init) => {
  log.push({ path, init })
  return new Response('block-bytes', { status: 200, statusText: 'OK', headers: { 'content-type': 'application/vnd.ipld.raw', 'set-cookie': 'a=b', 'x-secret': 'no', etag: '"abc"' } })
}

describe('a call that serves a row with a server of another integration', () => {
  it("tells the document the row's id, the integration's name and the origin it declared, as data and with no fetch", async () => {
    const r = rig()
    await serving(r, okFetch())
    const [call] = callsOf(r.sent)
    expect(call?.row).toEqual({ id: 'https://reader.example#reader@mynet', endpoint: { name: 'Gateway Co', origin: 'https://gateway.example' } })
    expect(() => structuredClone(call)).not.toThrow()
  })

  it('answers the document for a path with what the server said as data, only the headers that name the bytes, and nothing it could use as an address', async () => {
    const r = rig()
    const log: Array<{ path: string, init: unknown }> = []
    const { id } = await serving(r, okFetch(log))
    r.channel.receive({ type: 'row-fetch', id: 91, serving: id, path: '/ipfs/bafy?format=raw', headers: { accept: 'application/vnd.ipld.raw' } })
    await settle()
    expect(log).toEqual([{ path: '/ipfs/bafy?format=raw', init: { method: 'GET', headers: { accept: 'application/vnd.ipld.raw' } } }])
    const [answer] = fetched(r)
    expect(answer).toMatchObject({ id: 91, ok: true, status: 200, statusText: 'OK', headers: [['content-type', 'application/vnd.ipld.raw'], ['etag', '"abc"']] })
    expect(answer?.ok === true && new TextDecoder().decode(answer.body)).toBe('block-bytes')
  })

  it('reads a HEAD with no body', async () => {
    const r = rig()
    const { id } = await serving(r, okFetch())
    r.channel.receive({ type: 'row-fetch', id: 92, serving: id, path: '/x', method: 'HEAD' })
    await settle()
    expect(fetched(r)[0]).toMatchObject({ ok: true, body: new Uint8Array(0) })
  })

  it('lets go of whatever body answers a HEAD', async () => {
    const r = rig()
    const cancelled = vi.fn()
    const { id } = await serving(r, async () => new Response(new ReadableStream({ cancel: cancelled })))
    r.channel.receive({ type: 'row-fetch', id: 95, serving: id, path: '/x', method: 'HEAD' })
    await settle()
    expect(cancelled).toHaveBeenCalled()
  })

  it('refuses a read inside a call that carries no server, or none in flight, without asking any server', async () => {
    const r = rig()
    const asked = vi.fn(okFetch())
    const plain = await serving(r, asked, undefined, null)
    r.channel.receive({ type: 'row-fetch', id: 93, serving: plain.id, path: '/x' })
    r.channel.receive({ type: 'row-fetch', id: 94, serving: 9999, path: '/x' })
    await settle()
    expect(fetched(r)).toEqual([{ type: 'row-fetched', id: 93, ok: false, code: 'denied' }, { type: 'row-fetched', id: 94, ok: false, code: 'denied' }])
    expect(asked).not.toHaveBeenCalled()
  })

  it('stops answering once the call is over', async () => {
    const r = rig()
    const asked = vi.fn(okFetch())
    const { id, settled } = await serving(r, asked)
    r.channel.receive({ type: 'reply', id, ok: true, value: 1 })
    await settled
    r.channel.receive({ type: 'row-fetch', id: 95, serving: id, path: '/x' })
    await settle()
    expect(fetched(r)).toEqual([{ type: 'row-fetched', id: 95, ok: false, code: 'denied' }])
    expect(asked).not.toHaveBeenCalled()
  })

  it('ends a read whose call the asker no longer wants', async () => {
    const r = rig()
    const leaving = new AbortController()
    const never: RowFetcher = async () => await new Promise<Response>(() => {})
    const { id } = await serving(r, never, leaving.signal)
    r.channel.receive({ type: 'row-fetch', id: 96, serving: id, path: '/x' })
    await settle()
    leaving.abort()
    await settle()
    expect(fetched(r)).toEqual([{ type: 'row-fetched', id: 96, ok: false, code: 'closed' }])
  })

  it('reports the code a failed read carries, a refusal of the fence as denied, and an answer longer than a document may be handed as limit', async () => {
    const r = rig()
    const refusing: RowFetcher = async () => { throw Object.assign(new Error('no'), { name: 'EgressRefused' }) }
    const off: RowFetcher = async () => { throw Object.assign(new Error('off'), { code: 'unavailable' }) }
    const big: RowFetcher = async () => new Response(new Uint8Array(ROW_FETCH.bodyBytes + 1))
    const sends = async (fetch: RowFetcher, id: number): Promise<unknown> => {
      const call = await serving(r, fetch)
      r.channel.receive({ type: 'row-fetch', id, serving: call.id, path: '/x' })
      await settle()
      return fetched(r).find((message) => message.id === id)
    }
    expect(await sends(refusing, 101)).toMatchObject({ ok: false, code: 'denied' })
    expect(await sends(off, 102)).toMatchObject({ ok: false, code: 'unavailable' })
    expect(await sends(big, 103)).toMatchObject({ ok: false, code: 'limit' })
  })

  it('holds a call to a few reads at once', async () => {
    const r = rig()
    const waiting: Array<() => void> = []
    const slow: RowFetcher = async () => await new Promise<Response>((resolve) => { waiting.push(() => { resolve(new Response('')) }) })
    const { id } = await serving(r, slow)
    for (let index = 0; index <= ROW_FETCH.inFlightPerCall; index++) r.channel.receive({ type: 'row-fetch', id: 200 + index, serving: id, path: '/x' })
    await settle()
    expect(fetched(r)).toEqual([{ type: 'row-fetched', id: 200 + ROW_FETCH.inFlightPerCall, ok: false, code: 'limit' }])
    expect(waiting).toHaveLength(ROW_FETCH.inFlightPerCall)
  })

  it('refuses a read that names an address, a fragment or a header the message may not have, and strikes', async () => {
    const r = rig()
    const asked = vi.fn(okFetch())
    const { id } = await serving(r, asked)
    r.channel.receive({ type: 'row-fetch', id: 301, serving: id, path: 'https://evil.example/x' })
    r.channel.receive({ type: 'row-fetch', id: 302, serving: id, path: '/x#frag' })
    r.channel.receive({ type: 'row-fetch', id: 303, serving: id, path: '/x', origin: 'https://evil.example' })
    r.channel.receive({ type: 'row-fetch', id: 304, serving: id, path: '/x', method: 'POST' })
    await settle()
    expect(fetched(r).map((message) => [message.id, message.ok === false && message.code])).toEqual([[301, 'invalid'], [302, 'invalid'], [303, 'invalid'], [304, 'invalid']])
    expect(r.strikes).toHaveLength(4)
    expect(asked).not.toHaveBeenCalled()
  })
})
