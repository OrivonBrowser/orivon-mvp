import { afterEach, describe, expect, it, vi } from 'vitest'
import { serveRelay } from '../relay-page.js'
import type { PageNetwork, Relay } from '../relay-page.js'
import type { RelayPort } from '../relay-messages.js'
import { relayedNetwork } from '../relay-worker.js'
import type { RelayedNetwork } from '../relay-worker.js'

/** The page's socket: it records what it was sent and says what the test makes it say. */
class PageSocket extends EventTarget {
  static last: PageSocket | undefined
  binaryType = 'blob'
  protocol = ''
  readonly sent: unknown[] = []
  closed = false
  constructor (readonly url: string) { super(); PageSocket.last = this }
  send (data: unknown): void { this.sent.push(data) }
  close (): void { this.closed = true }
}

const ended: Array<() => void> = []
afterEach(() => { for (const end of ended.splice(0)) end(); PageSocket.last = undefined })

function relayed (fetch: PageNetwork['fetch'] = vi.fn()): { worker: RelayedNetwork, relay: Relay } {
  const { port1, port2 } = new MessageChannel()
  const relay = serveRelay(port1 as unknown as RelayPort, { fetch, WebSocket: PageSocket as unknown as PageNetwork['WebSocket'] })
  ended.push(() => { relay.close(); port2.close() })
  return { worker: relayedNetwork(port2 as unknown as RelayPort), relay }
}

type ClientSocket = EventTarget & { readyState: number, send: (data: unknown) => void, close: () => void }
const socketOf = async (worker: RelayedNetwork): Promise<{ client: ClientSocket, page: PageSocket }> => {
  const client = new worker.WebSocket('wss://gateway.example:9001/') as unknown as ClientSocket
  await vi.waitFor(() => { expect(PageSocket.last).toBeDefined() })
  return { client, page: PageSocket.last! }
}
const next = async (target: EventTarget, type: string): Promise<Event> => await new Promise((resolve) => { target.addEventListener(type, resolve, { once: true }) })

describe('the relay of a tunnel\'s Worker', () => {
  it('makes a request with the page\'s fetch and gives the Worker the answer with its address', async () => {
    const fetch = vi.fn(async () => new Response('directory', { status: 200, headers: { 'x-kept': 'yes' } }))
    const { worker } = relayed(fetch)
    const response = await worker.fetch('https://directory.example/nodes', { headers: { accept: 'application/json' } })
    expect([response.status, response.url, response.headers.get('x-kept'), await response.text()]).toEqual([200, 'https://directory.example/nodes', 'yes', 'directory'])
    expect(fetch).toHaveBeenCalledWith('https://directory.example/nodes', expect.objectContaining({ method: 'GET', headers: [['accept', 'application/json']] }))
  })

  it('refuses an address that is not https or wss, and asks the page\'s network for nothing', async () => {
    const fetch = vi.fn()
    const { worker } = relayed(fetch)
    await expect(worker.fetch('http://directory.example/')).rejects.toThrow('https addresses only')
    const socket = new worker.WebSocket('ws://gateway.example/')
    await next(socket, 'close')
    expect(fetch).not.toHaveBeenCalled()
    expect(PageSocket.last).toBeUndefined()
  })

  it('aborts the page\'s request when the Worker aborts its own', async () => {
    let signal: AbortSignal | undefined
    const { worker } = relayed(async (_url, init) => await new Promise((_resolve, reject) => { signal = init?.signal ?? undefined; signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) }))
    const abort = new AbortController()
    const asked = worker.fetch('https://directory.example/', { signal: abort.signal })
    await vi.waitFor(() => { expect(signal).toBeDefined() })
    abort.abort()
    await expect(asked).rejects.toThrow()
    await vi.waitFor(() => { expect(signal?.aborted).toBe(true) })
  })

  it('sends the bytes a socket was given when it was given them, though the client writes over its memory at once', async () => {
    const { worker } = relayed()
    const { client, page } = await socketOf(worker)
    page.dispatchEvent(new Event('open'))
    await next(client, 'open')
    const memory = new Uint8Array([0, 1, 2, 3, 4])
    client.send(memory.subarray(1, 4))
    memory.fill(9)
    await vi.waitFor(() => { expect(page.sent).toHaveLength(1) })
    expect([...new Uint8Array(page.sent[0] as ArrayBuffer)]).toEqual([1, 2, 3])
  })

  it('sends a packet the client made of parts of its memory with the bytes they held', async () => {
    const { worker } = relayed()
    const { client, page } = await socketOf(worker)
    page.dispatchEvent(new Event('open'))
    await next(client, 'open')
    const memory = new Uint8Array([0, 7, 8, 9])
    client.send(new worker.Blob([memory.subarray(1, 3), memory.slice(3).buffer]))
    memory.fill(0)
    await vi.waitFor(() => { expect(page.sent).toHaveLength(1) })
    expect([...new Uint8Array(page.sent[0] as ArrayBuffer)]).toEqual([7, 8, 9])
  })

  it('ends every connection of a Worker when the page closes the relay', async () => {
    const { worker, relay } = relayed()
    const { page } = await socketOf(worker)
    relay.close()
    expect(page.closed).toBe(true)
  })
})
