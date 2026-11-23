import { beforeEach, describe, expect, it, vi } from 'vitest'
import { asPage } from './main-world-socket.test-helpers.js'

// orivon.fetch through the real exposeOrivon: the isolated half (../fetch.ts), the builders executeInMainWorld installs, installOrivon's
// guarded member and the Response a page gets, with a fake MessagePort for the body. Only Electron is a double.
const invoke = vi.fn()
const on = vi.fn()
const sendSync = vi.fn()
let executeInMainWorld: ReturnType<typeof vi.fn> | undefined
const exposeInMainWorld = vi.fn()

vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: (...args: unknown[]) => invoke(...args),
    on: (...args: unknown[]) => on(...args),
    sendSync: (...args: unknown[]) => sendSync(...args)
  },
  contextBridge: {
    exposeInMainWorld: (...args: unknown[]) => exposeInMainWorld(...args),
    get executeInMainWorld () { return executeInMainWorld },
    set executeInMainWorld (fn) { executeInMainWorld = fn }
  }
}))

const { exposeOrivon } = await import('../orivon.js')
const { TIMEOUT_MS } = await import('../control-call.js')
const portListener = on.mock.calls.find(([channel]) => channel === 'orivon:port')?.[1] as (event: { ports: unknown[] }, payload: unknown) => void

type PageFetch = (input: unknown, init?: unknown) => Promise<Response & { checked: boolean, redirected: boolean }>
type Message = { data: unknown, ports: unknown[] }

/** A transferred port: a message sent before `onmessage` is assigned waits, as a port's do until it is started, and is dispatched in a task after. */
function fakePort (): { raw: { onmessage?: ((event: Message) => void) | undefined, postMessage: (message: unknown) => void, close: () => void }, sent: unknown[], closes: number, deliver: (message: unknown) => void } {
  const sent: unknown[] = []
  const waiting: unknown[] = []
  const state = { closes: 0 }
  let handler: ((event: Message) => void) | undefined
  const dispatch = (): void => { for (const data of waiting.splice(0)) handler?.({ data, ports: [] }) }
  const raw = {
    get onmessage () { return handler },
    set onmessage (fn: ((event: Message) => void) | undefined) { handler = fn; setTimeout(dispatch, 0) },
    postMessage: (message: unknown) => { sent.push(message) },
    close: () => { state.closes++ }
  }
  return { raw, sent, get closes () { return state.closes }, deliver: (message) => { waiting.push(message); if (handler !== undefined) setTimeout(dispatch, 0) } }
}

const head = { status: 200, statusText: 'OK', headers: [['content-type', 'text/plain']], url: 'ipfs://bafy/p', redirected: false, checked: true }
const ok = (result: unknown): { id: string, ok: true, result: unknown } => ({ id: 'r', ok: true, result })
const chunk = (text: string): Uint8Array => new TextEncoder().encode(text)

/** What the preload does in a page: every `executeInMainWorld` runs its function at once against one target. */
function pageFetch (): { fetch: PageFetch, target: Record<string, unknown> } {
  const target: Record<string, unknown> = {}
  executeInMainWorld = vi.fn((opts: { func: (...args: unknown[]) => void, args: unknown[] }) => { opts.func(...opts.args, target) })
  exposeOrivon()
  return { fetch: (asPage(target.orivon) as { fetch: PageFetch }).fetch, target }
}

beforeEach(() => {
  invoke.mockReset()
  sendSync.mockReset()
  exposeInMainWorld.mockReset()
  executeInMainWorld = undefined
})

describe('orivon.fetch through exposeOrivon', () => {
  it('reads a body the port delivered, including the bytes and the end that came before the page had a stream to put them in', async () => {
    const { fetch } = pageFetch()
    invoke.mockResolvedValue(ok({ ...head, id: 'fetch-a', hasBody: true }))
    const port = fakePort()
    const opening = fetch('ipfs://bafy/p')
    portListener({ ports: [port.raw] }, { handleId: 'fetch-a' })
    port.deliver({ kind: 'data', handleId: 'fetch-a', chunk: chunk('hel') })
    port.deliver({ kind: 'data', handleId: 'fetch-a', chunk: chunk('lo') })
    port.deliver({ kind: 'end', handleId: 'fetch-a' })

    const response = await opening

    expect(response.checked).toBe(true)
    expect(response.url).toBe('ipfs://bafy/p')
    expect(await response.text()).toBe('hello')
    expect(port.closes).toBe(1)
    const request = invoke.mock.calls[0]?.[1] as { method: string, payload: unknown, timeoutMs: number }
    expect(request).toMatchObject({ method: 'fetch.open', payload: { input: 'ipfs://bafy/p' }, timeoutMs: TIMEOUT_MS.fetch })
  })

  it('credits the browser as the page takes the body, over the port', async () => {
    const { fetch } = pageFetch()
    invoke.mockResolvedValue(ok({ ...head, id: 'fetch-b', hasBody: true }))
    const port = fakePort()
    portListener({ ports: [port.raw] }, { handleId: 'fetch-b' })
    const response = await fetch('x.example')
    port.deliver({ kind: 'data', handleId: 'fetch-b', chunk: new Uint8Array(100_000) })
    expect(port.sent).toEqual([])

    const reader = response.body?.getReader()
    await reader?.read()
    await new Promise((resolve) => { setTimeout(resolve, 5) })

    expect(port.sent).toEqual([{ kind: 'credit', handleId: 'fetch-b', bytesConsumed: 100_000 }])
  })

  it('waits for no port on a HEAD read and answers a null body', async () => {
    const { fetch } = pageFetch()
    invoke.mockResolvedValue(ok({ ...head, hasBody: false }))

    const response = await fetch('x.example', { method: 'HEAD' })

    expect(response.body).toBeNull()
    expect(invoke).toHaveBeenCalledOnce()
    expect(invoke.mock.calls[0]?.[1]).toMatchObject({ payload: { input: 'x.example', method: 'HEAD' } })
  })

  it('on abort before the head sends the browser the cancel of the pending open, whose `closed` answer ends the call', async () => {
    const { fetch } = pageFetch()
    const controller = new AbortController()
    let answerOpen: (envelope: unknown) => void = () => {}
    invoke.mockImplementation(async (_channel: string, request: { method: string }) => {
      if (request.method === 'fetch.open') return await new Promise((resolve) => { answerOpen = resolve })
      // The browser answers the pending open `closed` when it takes the cancel (ADR-0071).
      answerOpen({ id: 'r', ok: false, code: 'closed', message: 'orivon: closed' })
      return ok(undefined)
    })

    const pending = fetch('x.example', { signal: controller.signal })
    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: 'OrivonError', code: 'closed' })
    const [open, cancel] = invoke.mock.calls.map((args) => args[1] as { id: string, method: string, payload: unknown })
    expect(open).toMatchObject({ method: 'fetch.open' })
    expect(cancel).toMatchObject({ method: 'net.cancel', payload: { requestId: open?.id } })
  })

  it('on abort after the head closes the port and errors the body closed', async () => {
    const { fetch } = pageFetch()
    const controller = new AbortController()
    invoke.mockResolvedValue(ok({ ...head, id: 'fetch-c', hasBody: true }))
    const port = fakePort()
    portListener({ ports: [port.raw] }, { handleId: 'fetch-c' })
    const response = await fetch('x.example', { signal: controller.signal })
    const reading = response.text()

    controller.abort()

    await expect(reading).rejects.toMatchObject({ name: 'OrivonError', code: 'closed' })
    expect(port.closes).toBe(1)
  })

  it('when the page cancels the body closes the port', async () => {
    const { fetch } = pageFetch()
    invoke.mockResolvedValue(ok({ ...head, id: 'fetch-d', hasBody: true }))
    const port = fakePort()
    portListener({ ports: [port.raw] }, { handleId: 'fetch-d' })
    const response = await fetch('x.example')

    await response.body?.cancel()

    expect(port.closes).toBe(1)
  })

  it('rejects with the closed set\'s code when the browser refuses, and a page that was not granted gets denied', async () => {
    const { fetch } = pageFetch()
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'denied', message: 'orivon: denied' })

    await expect(fetch('x.example')).rejects.toMatchObject({ name: 'OrivonError', code: 'denied' })
  })

  it('shows the page no port, id or closure: the Response and the whole window.orivon.fetch call hold only the platform\'s own objects', async () => {
    const { fetch } = pageFetch()
    invoke.mockResolvedValue(ok({ ...head, id: 'fetch-e', hasBody: true }))
    const port = fakePort()
    portListener({ ports: [port.raw] }, { handleId: 'fetch-e' })

    const response = await fetch('x.example')

    expect(Object.getOwnPropertyNames(response)).toEqual(['url', 'redirected', 'checked'])
    expect(Object.getPrototypeOf(response.body)).toBe(ReadableStream.prototype)
  })
})
