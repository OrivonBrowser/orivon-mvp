// The pair that carries the server of a row to a document (`CallRow.endpoint`): the call message names the integration and its origin as data, the document's `fetch` for it asks the browser for a path
// (`row-fetch`) inside the call that serves the row, and the browser's `row-fetched` becomes a `Response`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installHostApi } from '../integration-host-world.js'
import { createHostRuntime } from '../integration-host-surface.js'
import type { ChannelEnd, HostBridge, HostDispatch, HostRuntime } from '../integration-host-surface.js'

const CODE = 'PROTOCOL_0_1'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })
const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

/** The installer as the main world gets it: its source text, evaluated afresh with nothing of this module around it. */
const serialised = new Function(`return (${installHostApi.toString()})`)() as typeof installHostApi

const ROW = { id: 'https://reader.example#reader@mynet', endpoint: { name: 'Gateway Co', origin: 'https://gateway.example' } }

/** A document whose `canonical` keeps the context it was handed, on a bridge whose `rowFetch` is the one given. */
function standing (rowFetch?: HostBridge['rowFetch']) {
  const contexts: Array<Record<string, any>> = []
  let dispatch: HostDispatch | undefined
  const bridge: HostBridge = {
    provide: (_code, _names, handed) => { dispatch = handed },
    onForget: () => {},
    use: async () => await Promise.resolve([]),
    callCode: async () => await Promise.resolve(null),
    callStream: () => ({ next: async () => await Promise.resolve({ done: true, value: undefined }), cancel: () => {} }),
    progress: () => {},
    condition: () => {},
    report: () => {},
    ...(rowFetch === undefined ? {} : { rowFetch })
  }
  const target: { orivonIntegration?: unknown } = {}
  serialised(bridge, target)
  ;(target.orivonIntegration as { provide: (code: unknown, implementation: unknown) => void }).provide(CODE, { canonical: (context: Record<string, any>) => { contexts.push(context); return { name: 'x', refusal: null } } })
  return { dispatch: dispatch as HostDispatch, contexts }
}

describe('the server of a row, in the main world', () => {
  it("is on the context as the integration's name, its origin and a `fetch`, frozen, and the `fetch` answers a Response made of what the browser read", async () => {
    const asked: unknown[][] = []
    const { dispatch, contexts } = standing(async (...args) => { asked.push(args); return await Promise.resolve({ status: 200, statusText: 'OK', headers: [['content-type', 'application/octet-stream']], body: new Uint8Array([1, 2, 3]) }) })
    await dispatch(7, 'canonical', 1, Date.now() + 60_000, ['mynet', 'x'], undefined, ROW)
    const endpoint = contexts[0]?.['row'].endpoint
    expect(endpoint).toMatchObject({ name: 'Gateway Co', origin: 'https://gateway.example' })
    expect(Object.isFrozen(endpoint) && Object.isFrozen(contexts[0]?.['row'])).toBe(true)
    const response: Response = await endpoint.fetch('/ipfs/bafy', { method: 'GET', headers: { accept: '*/*' } })
    expect(asked).toEqual([[7, '/ipfs/bafy', { method: 'GET', headers: { accept: '*/*' } }]])
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual([1, 2, 3])
  })

  it('makes a Response with no body for a status that has none, and an empty one', async () => {
    const answers = [{ status: 304, statusText: '', headers: [], body: new Uint8Array([9]) }, { status: 200, statusText: 'OK', headers: [], body: new Uint8Array(0) }]
    const { dispatch, contexts } = standing(async () => await Promise.resolve(answers.shift()))
    await dispatch(7, 'canonical', 1, Date.now() + 60_000, ['mynet', 'x'], undefined, ROW)
    const endpoint = contexts[0]?.['row'].endpoint
    expect((await endpoint.fetch('/a') as Response).body).toBeNull()
    expect((await endpoint.fetch('/b') as Response).body).toBeNull()
  })

  it('rejects with the code the browser gave, and with `denied` in a document whose bridge has no way to read a row', async () => {
    const refused = standing(async () => await Promise.reject({ code: 'limit', message: 'slow down' }))
    await refused.dispatch(1, 'canonical', 1, Date.now() + 60_000, ['mynet', 'x'], undefined, ROW)
    await expect(refused.contexts[0]?.['row'].endpoint.fetch('/x')).rejects.toMatchObject({ code: 'limit' })
    const none = standing()
    await none.dispatch(1, 'canonical', 1, Date.now() + 60_000, ['mynet', 'x'], undefined, ROW)
    await expect(none.contexts[0]?.['row'].endpoint.fetch('/x')).rejects.toMatchObject({ code: 'denied' })
  })

  it("leaves a row of the integration's own as it was: its word and no server", async () => {
    const { dispatch, contexts } = standing()
    await dispatch(1, 'canonical', 1, Date.now() + 60_000, ['mynet', 'x'], undefined, { id: 'a#b@c', own: 'node' })
    expect(contexts[0]?.['row']).toEqual({ id: 'a#b@c', own: 'node' })
  })
})

function end (): ChannelEnd & { sent: unknown[], arrive: (data: unknown) => void } {
  const port = { sent: [] as unknown[], onmessage: null as ((event: { data: unknown }) => void) | null, postMessage: (message: unknown) => { port.sent.push(message) }, start: () => {}, close: () => {}, arrive: (data: unknown) => { port.onmessage?.({ data }) } }
  return port as unknown as ChannelEnd & { sent: unknown[], arrive: (data: unknown) => void }
}

describe("the document's request for a path of a row's server", () => {
  /** A runtime that answers `canonical` once released, so that the call is in flight while the document reads. */
  function inCall () {
    const port = end()
    const runtime: HostRuntime = createHostRuntime({ [CODE]: ['canonical'] })
    runtime.bridge.provide(CODE, ['canonical'], async () => await new Promise(() => {}), () => {}, async () => await Promise.resolve({ ok: true, done: true }))
    runtime.accept(port)
    port.arrive({ type: 'call', id: 5, code: CODE, fn: 'canonical', args: ['mynet', 'x'], depth: 1, deadlineAt: Date.now() + 60_000, row: ROW })
    return { runtime, port }
  }

  it('is sent naming the call it is made inside and a path, and is settled by the answer', async () => {
    const { runtime, port } = inCall()
    await settle()
    const read = runtime.bridge.rowFetch?.(5, '/ipfs/bafy', { method: 'GET', headers: { accept: '*/*' } })
    await settle()
    const sent = port.sent.find((message) => (message as { type?: unknown }).type === 'row-fetch') as { id: number, serving: number, path: string, headers: unknown }
    expect(sent).toMatchObject({ serving: 5, path: '/ipfs/bafy', method: 'GET', headers: { accept: '*/*' } })
    expect(Object.keys(sent).sort()).toEqual(['headers', 'id', 'method', 'path', 'serving', 'type'])
    port.arrive({ type: 'row-fetched', id: sent.id, ok: true, status: 200, statusText: 'OK', headers: [['etag', '"a"']], body: new Uint8Array([4]) })
    expect(await read).toEqual({ status: 200, statusText: 'OK', headers: [['etag', '"a"']], body: new Uint8Array([4]) })
  })

  it('is refused by the browser with a code, which the document is rejected with', async () => {
    const { runtime, port } = inCall()
    await settle()
    const read = runtime.bridge.rowFetch?.(5, '/x', undefined)
    const rejected = expect(read).rejects.toMatchObject({ code: 'denied' })
    await settle()
    const sent = port.sent.find((message) => (message as { type?: unknown }).type === 'row-fetch') as { id: number }
    port.arrive({ type: 'row-fetched', id: sent.id, ok: false, code: 'denied' })
    await rejected
  })

  it('is refused here, before anything is sent, for a call that is not in flight, a path that is no text or a method that writes', async () => {
    const { runtime, port } = inCall()
    await settle()
    await expect(runtime.bridge.rowFetch?.(99, '/x', undefined)).rejects.toMatchObject({ code: 'closed' })
    await expect(runtime.bridge.rowFetch?.(5, 7, undefined)).rejects.toMatchObject({ code: 'invalid' })
    await expect(runtime.bridge.rowFetch?.(5, '/x', { method: 'POST' })).rejects.toMatchObject({ code: 'invalid' })
    expect(port.sent.filter((message) => (message as { type?: unknown }).type === 'row-fetch')).toEqual([])
  })

  it('takes no answer that is not data within the bound', async () => {
    const { runtime, port } = inCall()
    await settle()
    const read = runtime.bridge.rowFetch?.(5, '/x', undefined)
    await settle()
    const sent = port.sent.find((message) => (message as { type?: unknown }).type === 'row-fetch') as { id: number }
    port.arrive({ type: 'row-fetched', id: sent.id, ok: true, status: 200, statusText: 'OK', headers: [], body: 'not bytes' })
    port.arrive({ type: 'row-fetched', id: sent.id, ok: true, status: 99, statusText: 'OK', headers: [], body: new Uint8Array(0) })
    port.arrive({ type: 'row-fetched', id: sent.id, ok: true, status: 200, statusText: 'OK', headers: [], body: new Uint8Array(1), extra: 1 })
    let settled = false
    read?.then(() => { settled = true }, () => { settled = true })
    await settle(10)
    expect(settled).toBe(false)
  })
})
