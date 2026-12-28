import { beforeEach, describe, expect, it, vi } from 'vitest'

// ../fetch.ts's `fetchOpen`: the isolated world's half of `orivon.fetch`. ../control-call.ts and ../net.ts import `ipcRenderer` from
// 'electron' at module scope, and ../net.ts registers its PORT_CHANNEL listener once at load, so both are mocked before the import.
const invoke = vi.fn()
const on = vi.fn()
vi.mock('electron', () => ({ ipcRenderer: { invoke: (...args: unknown[]) => invoke(...args), on: (...args: unknown[]) => on(...args) } }))

const { fetchOpen } = await import('../fetch.js')
const { TIMEOUT_MS } = await import('../control-call.js')
// Captured now: `on.mockReset()` below wipes the call history, but not a reference taken here.
const portListener = on.mock.calls.find(([channel]) => channel === 'orivon:port')?.[1] as (event: { ports: unknown[] }, payload: unknown) => void

type Message = { data: unknown, ports: unknown[] }

/** What a transferred MessagePort is to ../ports/socket.ts's `wrapPort`: `onmessage` is assigned, `postMessage` and `close` are called. */
function fakePort (): { raw: { onmessage?: ((event: Message) => void) | undefined, postMessage: (message: unknown) => void, close: () => void }, sent: unknown[], closes: number, deliver: (message: unknown) => void } {
  const sent: unknown[] = []
  const state = { closes: 0 }
  const raw = {
    onmessage: undefined as ((event: Message) => void) | undefined,
    postMessage: (message: unknown) => { sent.push(message) },
    close: () => { state.closes++ }
  }
  return { raw, sent, get closes () { return state.closes }, deliver: (message) => { raw.onmessage?.({ data: message, ports: [] }) } }
}

const descriptor = { id: 'fetch-1', status: 200, statusText: 'OK', headers: [['content-type', 'text/plain']], url: 'https://example.com/', redirected: false, checked: false, hasBody: true }
const reply = (result: unknown): { id: string, ok: true, result: unknown } => ({ id: 'r', ok: true, result })
const sentRequests = (): Array<{ id: string, method: string, payload: unknown, timeoutMs: number }> => invoke.mock.calls.map((args) => args[1] as { id: string, method: string, payload: unknown, timeoutMs: number })

beforeEach(() => { invoke.mockReset() })

describe('fetchOpen -- the head', () => {
  it('sends the payload under the budget of a head, and answers the head without the id that names its port', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, hasBody: false, id: undefined }))

    const opened = await fetchOpen({ input: 'vitalik.eth', method: 'HEAD' })

    expect(sentRequests()).toEqual([expect.objectContaining({ method: 'fetch.open', payload: { input: 'vitalik.eth', method: 'HEAD' }, timeoutMs: TIMEOUT_MS.fetch })])
    expect(opened.head).toEqual({ status: 200, statusText: 'OK', headers: [['content-type', 'text/plain']], url: 'https://example.com/', redirected: false, checked: false, hasBody: false })
    expect(Object.keys(opened).sort()).toEqual(['cancel', 'head', 'onData', 'onReadEnd', 'reportConsumed'])
  })

  it('waits for no port when there is no body, and its closures do nothing', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, hasBody: false, id: undefined, status: 404 }))

    const opened = await fetchOpen({ input: 'example.com' })
    opened.onData(() => { throw new Error('no body') })
    opened.onReadEnd(() => { throw new Error('no body') })
    opened.reportConsumed(10)

    expect(() => { opened.cancel() }).not.toThrow()
    expect(opened.head.status).toBe(404)
  })

  it('passes the browser\'s refusal on with its code and platform code', async () => {
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'unreachable', message: 'orivon: unreachable', platformCode: 'ENOTFOUND' })

    await expect(fetchOpen({ input: 'x.example' })).rejects.toMatchObject({ code: 'unreachable', platformCode: 'ENOTFOUND' })
  })

  it('sends a cancel for the pending open when the page abandons it', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, hasBody: false }))
    let abandon: () => void = () => {}

    await fetchOpen({ input: 'x.example' }, (listener) => { abandon = listener })
    abandon()

    const [open, cancel] = sentRequests()
    expect(cancel).toMatchObject({ method: 'net.cancel', payload: { requestId: open?.id } })
  })

  it('refuses an answer that is not a head, and a body that came with no id', async () => {
    invoke.mockResolvedValueOnce(reply({ ...descriptor, status: '200' }))
    await expect(fetchOpen({ input: 'x.example' })).rejects.toMatchObject({ code: 'internal' })
    invoke.mockResolvedValueOnce(reply(null))
    await expect(fetchOpen({ input: 'x.example' })).rejects.toMatchObject({ code: 'internal' })
    invoke.mockResolvedValueOnce(reply({ ...descriptor, id: undefined }))
    await expect(fetchOpen({ input: 'x.example' })).rejects.toMatchObject({ code: 'internal' })
  })

  it('leaves out of the head a header that is not a pair of strings', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, hasBody: false, headers: [['a', '1'], ['b'], [2, 'x'], 'c', ['d', '4']] }))

    const opened = await fetchOpen({ input: 'x.example' })

    expect(opened.head.headers).toEqual([['a', '1'], ['d', '4']])
  })
})

describe('fetchOpen -- the body', () => {
  it('answers once the port has arrived, in either order, and hands the closures the page\'s stream is built from', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, id: 'fetch-first' }))
    const first = fakePort()
    portListener({ ports: [first.raw] }, { handleId: 'fetch-first' })
    const early = await fetchOpen({ input: 'x.example' })

    invoke.mockResolvedValue(reply({ ...descriptor, id: 'fetch-later' }))
    const later = fakePort()
    const opening = fetchOpen({ input: 'x.example' })
    await Promise.resolve()
    portListener({ ports: [later.raw] }, { handleId: 'fetch-later' })
    const lateOpened = await opening

    expect(early.head.hasBody).toBe(true)
    expect(lateOpened.head.hasBody).toBe(true)
    expect(Object.keys(early)).not.toContain('id')
    expect(Object.keys(early.head)).not.toContain('id')
  })

  it('replays in order what the port sent before the page registered its listeners, the end included', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, id: 'fetch-early' }))
    const port = fakePort()
    portListener({ ports: [port.raw] }, { handleId: 'fetch-early' })
    const opened = await fetchOpen({ input: 'x.example' })

    port.deliver({ kind: 'data', handleId: 'fetch-early', chunk: new Uint8Array([1]) })
    port.deliver({ kind: 'data', handleId: 'fetch-early', chunk: new Uint8Array([2]) })
    port.deliver({ kind: 'end', handleId: 'fetch-early' })
    const seen: unknown[] = []
    opened.onData((chunk) => { seen.push(Array.from(chunk)) })
    opened.onReadEnd((code) => { seen.push(['end', code]) })

    expect(seen).toEqual([[1], [2], ['end', undefined]])
  })

  it('passes live what the port sends after the page registered, and the end with its code', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, id: 'fetch-live' }))
    const port = fakePort()
    portListener({ ports: [port.raw] }, { handleId: 'fetch-live' })
    const opened = await fetchOpen({ input: 'x.example' })
    const seen: unknown[] = []
    opened.onData((chunk) => { seen.push(Array.from(chunk)) })
    opened.onReadEnd((code, platformCode) => { seen.push(['end', code, platformCode]) })

    port.deliver({ kind: 'data', handleId: 'fetch-live', chunk: new Uint8Array([7]) })
    port.deliver({ kind: 'end', handleId: 'fetch-live', code: 'reset', platformCode: 'ECONNRESET' })

    expect(seen).toEqual([[7], ['end', 'reset', 'ECONNRESET']])
  })

  it('closes the port when the read ends, and again harmlessly on a cancel after it', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, id: 'fetch-end' }))
    const port = fakePort()
    portListener({ ports: [port.raw] }, { handleId: 'fetch-end' })
    const opened = await fetchOpen({ input: 'x.example' })
    opened.onReadEnd(() => {})

    port.deliver({ kind: 'end', handleId: 'fetch-end' })
    expect(port.closes).toBe(1)
    expect(() => { opened.cancel() }).not.toThrow()
  })

  it('closes the port on a cancel, which is what ends the browser\'s read', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, id: 'fetch-cancel' }))
    const port = fakePort()
    portListener({ ports: [port.raw] }, { handleId: 'fetch-cancel' })
    const opened = await fetchOpen({ input: 'x.example' })

    opened.cancel()

    expect(port.closes).toBe(1)
  })

  it('reports what the page took as credit on the port', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, id: 'fetch-credit' }))
    const port = fakePort()
    portListener({ ports: [port.raw] }, { handleId: 'fetch-credit' })
    const opened = await fetchOpen({ input: 'x.example' })

    opened.reportConsumed(100_000)

    expect(port.sent).toEqual([{ kind: 'credit', handleId: 'fetch-credit', bytesConsumed: 100_000 }])
  })

  it('ignores a message that names another handle', async () => {
    invoke.mockResolvedValue(reply({ ...descriptor, id: 'fetch-mine' }))
    const port = fakePort()
    portListener({ ports: [port.raw] }, { handleId: 'fetch-mine' })
    const opened = await fetchOpen({ input: 'x.example' })
    const seen: unknown[] = []
    opened.onData((chunk) => { seen.push(chunk) })

    port.deliver({ kind: 'data', handleId: 'someone-elses', chunk: new Uint8Array([1]) })

    expect(seen).toEqual([])
  })
})
