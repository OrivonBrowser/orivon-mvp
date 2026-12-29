// The Worker's script, run in this process against a stand-in module: its globals are the test's to give and to put back.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FromTunnel, ToTunnel } from '../tunnel-worker.js'

interface Fake {
  options: Array<Record<string, unknown>>
  connected: string[]
  sent: Array<{ host: string, port: number, bytes: number[] }>
  answer: 'address' | 'no-such-name' | 'silent'
  connectFails: boolean
  bindFails: boolean
  gatewayFails: boolean
}

/** The exports the client's glue has, reading what the test asked of it off the globals. */
const GLUE = `
const fake = () => globalThis.__nymFake
export function initSync () {}
export function main () {}
export async function setupMixTunnel (options) { fake().options.push({ disablePoissonTraffic: options.disablePoissonTraffic, disableCoverTraffic: options.disableCoverTraffic })
  if (!fake().gatewayFails) return
  console.log('registering with gateway ' + options.gateway)
  console.warn('failed to measure 203.0.113.44 (entry.gateway.example): timed out')
  console.error('could not find any valid shared keys for gateway 9rTk2mWqXcVbN4LpZs7HdYeGfJaU3oE5iKtR8vBxQnMc')
  throw new Error('the gateway did not answer')
}
export async function connectTcp (host, port) {
  if (fake().connectFails) throw new Error('TCP connect timed out')
  fake().connected.push(host)
  return { read: async () => null, write: async () => {}, close: async () => {} }
}
export async function bindUdp () {
  if (fake().bindFails) throw new Error('no datagram socket')
  const inbox = []
  let wake
  return {
    sendTo: async (host, port, bytes) => {
      fake().sent.push({ host, port, bytes: [...bytes] })
      if (fake().answer === 'silent') return
      let end = 12
      while (bytes[end] !== 0) end += bytes[end] + 1
      const missing = fake().answer === 'no-such-name'
      const record = missing ? [] : [0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 203, 0, 113, 7]
      const data = new Uint8Array([bytes[0], bytes[1], 0x81, missing ? 0x83 : 0x80, 0, 1, 0, missing ? 0 : 1, 0, 0, 0, 0, ...bytes.subarray(12, end + 5), ...record])
      inbox.push({ data, host, port })
      wake?.()
    },
    recv: async () => { while (inbox.length === 0) await new Promise((resolve) => { wake = resolve }); return inbox.shift() },
    close: () => {}
  }
}
`

type Uncaught = (event: { preventDefault: () => void }) => void
const uncaught = new Map<string, Uncaught>()
const scope: { onmessage: ((event: MessageEvent) => void) | null, postMessage: (message: FromTunnel) => void, addEventListener: (type: string, listener: Uncaught) => void } = {
  onmessage: null, postMessage: () => {}, addEventListener: (type, listener) => { uncaught.set(type, listener) }
}
const saved = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket, Blob: globalThis.Blob, self: (globalThis as { self?: unknown }).self }
const posted: FromTunnel[] = []
let fake: Fake

beforeAll(async () => {
  Object.assign(globalThis, { self: scope })
  scope.postMessage = (message) => { posted.push(message) }
  await import('../tunnel-worker.js')
})
afterAll(() => { Object.assign(globalThis, saved) })
afterEach(() => { posted.length = 0; vi.useRealTimers() })

const send = (message: ToTunnel): void => { scope.onmessage?.({ data: message } as MessageEvent) }
const answerTo = async (id: number): Promise<FromTunnel> => await vi.waitFor(() => {
  const found = posted.find((each) => 'id' in each && each.id === id)
  if (found === undefined) throw new Error('no answer yet')
  return found
}, { timeout: 20_000, interval: 5 })

async function start (change: Partial<Fake> = {}, log = true): Promise<void> {
  fake = { options: [], connected: [], sent: [], answer: 'address', connectFails: false, bindFails: false, gatewayFails: false, ...change }
  Object.assign(globalThis, { __nymFake: fake })
  const { port2 } = new MessageChannel()
  // A module's text is cached by its address, so each start has its own.
  const glue = `data:text/javascript;base64,${Buffer.from(`${GLUE}// ${Math.random().toString(36)}`).toString('base64')}`
  send({ type: 'start', module: {} as WebAssembly.Module, glue, relay: port2 as unknown as globalThis.MessagePort, clientId: 'x', options: { disablePoissonTraffic: true, disableCoverTraffic: false }, log })
  await vi.waitFor(() => { expect(posted.map((each) => each.type)).toContain(fake.gatewayFails ? 'failed' : 'ready') })
  port2.close()
}

describe('the Worker of a tunnel', () => {
  it('looks a name up through the tunnel\'s own datagrams, and gives the client the address, never the name', async () => {
    await start()
    send({ type: 'connect', id: 1, host: 'service.example', port: 443 })
    expect((await answerTo(1)).type).toBe('connected')
    expect(fake.sent[0]).toMatchObject({ host: '8.8.8.8', port: 53 })
    expect(fake.connected).toEqual(['203.0.113.7'])
  })

  it('opens an address without a lookup', async () => {
    await start()
    send({ type: 'connect', id: 2, host: '203.0.113.9', port: 443 })
    await answerTo(2)
    expect([fake.connected, fake.sent]).toEqual([['203.0.113.9'], []])
  })

  it.each([
    ['a name that does not exist is not found', { answer: 'no-such-name' as const }, 'nothing.example', 'notFound'],
    ['the client\'s own connect timeout is the destination\'s', { connectFails: true }, '203.0.113.9', 'reset'],
    ['a datagram socket that cannot be bound is the tunnel\'s', { bindFails: true }, 'anything.example', undefined]
  ])('says whose fault it is: %s', async (_label, change, host, code) => {
    await start(change)
    send({ type: 'connect', id: 3, host, port: 443 })
    const answer = await answerTo(3)
    expect(answer.type).toBe('refused')
    expect((answer as { code?: string }).code).toBe(code)
    expect(fake.connected).toEqual([])
  })

  it('counts a name nobody answered for against the tunnel', async () => {
    await start({ answer: 'silent' })
    vi.useFakeTimers()
    send({ type: 'connect', id: 4, host: 'silent.example', port: 443 })
    await vi.advanceTimersByTimeAsync(13_000)
    const answer = posted.find((each) => 'id' in each && each.id === 4)
    expect(answer?.type).toBe('refused')
    expect((answer as { code?: string }).code).toBeUndefined()
  })
})

describe('what the client says of itself', () => {
  const METHODS = ['log', 'info', 'debug', 'warn', 'error'] as const
  const own = { ...console }
  const lines: string[] = []
  beforeEach(() => {
    lines.length = 0
    uncaught.clear()
    for (const method of METHODS) console[method] = (...parts: unknown[]) => { lines.push(parts.map(String).join(' ')) }
  })
  afterEach(() => { for (const method of METHODS) console[method] = own[method] })

  it('stays in the Worker when a gateway fails: no address, site or key of it is written at any level', async () => {
    await start({ gatewayFails: true }, false)
    expect(lines).toEqual([])
    const left = ['error', 'unhandledrejection'].filter((type) => {
      let kept = false
      uncaught.get(type)?.({ preventDefault: () => { kept = true } })
      return !kept
    })
    expect(left, 'an error nobody caught is the browser\'s to write, unless it is kept here').toEqual([])
  })

  it('is written with the package\'s own log on', async () => {
    await start({ gatewayFails: true }, true)
    expect(lines).toHaveLength(3)
    expect(uncaught.size).toBe(0)
  })
})
