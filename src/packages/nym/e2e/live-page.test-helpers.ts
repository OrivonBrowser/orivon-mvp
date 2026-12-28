// The hidden page of the live spec (e2e-nym-live.test.ts): the smallest page that offers the mixnet client as a tunnel. It registers its
// opener at once, runs one Worker for each isolation token, and keeps what the spec asks for: when each tunnel came up, which hosts its
// Worker reached, and what the page's storage holds. No probe tells a token.
import type { OrivonIntegrationHost, TunnelTarget, TunnelStream } from '../../../contracts/index.js'
import { serveRelay } from '../integration/relay-page.js'
import { pageNetwork } from '../integration/page-network.js'
import type { Datagram } from '../integration/streams.js'
import type { FromTunnel, ToTunnel } from '../integration/tunnel-worker.js'
import type { MixPrivacyOptions as MixOptions } from '../settings.js'

const host = (window as unknown as { orivonIntegration: OrivonIntegrationHost }).orivonIntegration
const network = pageNetwork(async (options) => await host.net!.connectSecure(options))
const START_ATTEMPTS = 3
const START_TIMEOUT_MS = 30_000

type Opened = Extract<FromTunnel, { type: 'connected' | 'bound' }>

/** `ToTunnel` as the page writes it: the id is added when it is sent. */
type Ask = { readonly type: 'connect', readonly host: string, readonly port: number } | { readonly type: 'datagrams' }

interface Running {
  readonly ask: (message: Ask) => Promise<Opened>
  readonly end: () => void
}

interface Facts {
  readonly name: string
  state: 'starting' | 'up' | 'failed' | 'ended'
  attempts: number
  startMs: number | null
  error: string | null
  gateways: string[]
  fetched: string[]
}

const tunnels = new Map<string, { readonly facts: Facts, readonly running: Promise<Running> }>()
let made = 0
let compiled: Promise<WebAssembly.Module> | undefined
let options: MixOptions = { disablePoissonTraffic: true, disableCoverTraffic: false }

const compile = async (): Promise<WebAssembly.Module> => await (compiled ??= fetch('/smolmix_wasm_bg.wasm').then(async (response) => await WebAssembly.compile(await response.arrayBuffer())))

async function attempt (facts: Facts): Promise<Running> {
  const module = await compile()
  const { port1, port2 } = new MessageChannel()
  const worker = new Worker('/tunnel-worker.js', { name: 'nym-tunnel' })
  const relay = serveRelay(port1, {
    fetch: async (input, init) => {
      facts.fetched.push(new URL(String(input)).host)
      return await network.fetch(input, init)
    },
    WebSocket: new Proxy(network.WebSocket, {
      construct: (target, args: [string, string[]]) => {
        facts.gateways.push(new URL(args[0]).host)
        return new target(...args)
      }
    })
  })
  const end = (): void => { worker.terminate(); relay.close() }
  const waiting = new Map<number, { resolve: (message: Opened) => void, reject: (error: Error) => void }>()
  let last = 0
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('no gateway answered in time')) }, START_TIMEOUT_MS)
      worker.onerror = (event) => { reject(new Error(`the Worker failed: ${event.message}`)) }
      worker.onmessage = (event) => {
        const message = event.data as FromTunnel
        if (message.type === 'ready') { clearTimeout(timer); resolve() }
        else if (message.type === 'failed') { clearTimeout(timer); reject(new Error(message.message)) }
        else {
          const asked = waiting.get(message.id)
          waiting.delete(message.id)
          if (message.type === 'refused') asked?.reject(new Error(message.message))
          else asked?.resolve(message)
        }
      }
      const start: ToTunnel = { type: 'start', module, glue: '/smolmix_wasm.js', relay: port2, clientId: crypto.randomUUID(), options, log: false }
      worker.postMessage(start, [port2])
    })
  } catch (error) {
    end()
    throw error
  }
  return {
    end,
    ask: async (message) => await new Promise<Opened>((resolve, reject) => {
      const id = ++last
      waiting.set(id, { resolve, reject })
      worker.postMessage({ ...message, id } satisfies ToTunnel)
    })
  }
}

async function bringUp (facts: Facts): Promise<Running> {
  const began = performance.now()
  for (;;) {
    facts.attempts += 1
    try {
      const running = await attempt(facts)
      facts.state = 'up'
      facts.startMs = Math.round(performance.now() - began)
      return running
    } catch (error) {
      facts.error = error instanceof Error ? error.message : String(error)
      if (facts.attempts >= START_ATTEMPTS) { facts.state = 'failed'; throw error }
    }
  }
}

function tunnelOf (token: string): { readonly facts: Facts, readonly running: Promise<Running> } {
  const known = tunnels.get(token)
  if (known !== undefined) return known
  const facts: Facts = { name: `tunnel-${String(++made)}`, state: 'starting', attempts: 0, startMs: null, error: null, gateways: [], fetched: [] }
  const entry = { facts, running: bringUp(facts) }
  entry.running.catch(() => {})
  tunnels.set(token, entry)
  return entry
}

function named (name: string): { readonly facts: Facts, readonly running: Promise<Running> } {
  const found = [...tunnels.values()].find(({ facts }) => facts.name === name)
  if (found === undefined) throw new Error(`no ${name}`)
  return found
}

host.provideTunnel?.(async (target: TunnelTarget): Promise<TunnelStream> => {
  const running = await tunnelOf(target.isolation).running
  const opened = await running.ask({ type: 'connect', host: target.host, port: target.port })
  if (opened.type !== 'connected') throw new Error('the Worker answered with another kind of channel')
  return { readable: opened.readable, writable: opened.writable }
})

/** An A query for `name`, as RFC 1035 writes it. */
function query (name: string): Uint8Array {
  const labels = name.split('.').flatMap((label) => [label.length, ...new TextEncoder().encode(label)])
  return new Uint8Array([0x4f, 0x52, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, ...labels, 0, 0, 1, 0, 1])
}

const codeOf = async (work: Promise<unknown>): Promise<string> => await work.then(() => 'reached', (error: unknown) => String((error as { code?: unknown }).code ?? error))

Object.assign(window, {
  liveFacts: () => [...tunnels.values()].map(({ facts }) => facts),
  liveCompile: async () => { await compile() },
  /** Brings up `count` more tunnels, each its own identity, all at once. */
  liveStart: async (count: number) => { await Promise.allSettled(Array.from({ length: count }, async () => await tunnelOf(crypto.randomUUID()).running)) },
  livePrivacy: (poissonOff: boolean) => { options = { ...options, disablePoissonTraffic: poissonOff } },
  /** Ends the tunnels named, or all of them, by ending their Workers. */
  liveEnd: async (names: string[] | null) => {
    for (const [token, { facts, running }] of [...tunnels]) {
      if (names !== null && !names.includes(facts.name)) continue
      tunnels.delete(token)
      facts.state = 'ended'
      await running.then(({ end }) => { end() }, () => {})
    }
  },
  /** One DNS query sent to `8.8.8.8:53` as a datagram through the tunnel, asked again each 4 s: what the answer says. */
  liveDatagram: async (name: string) => {
    const opened = await (await named(name).running).ask({ type: 'datagrams' })
    if (opened.type !== 'bound') throw new Error('the Worker answered with another kind of channel')
    const reader = opened.readable.getReader()
    const writer = opened.writable.getWriter()
    const began = performance.now()
    let sent = 0
    const send = async (): Promise<void> => { sent += 1; await writer.write({ data: query('example.com'), address: '8.8.8.8', port: 53 } satisfies Datagram) }
    await send()
    const again = setInterval(() => { send().catch(() => {}) }, 4_000)
    try {
      const { value } = await Promise.race([reader.read(), new Promise<never>((_resolve, reject) => { setTimeout(() => { reject(new Error('no datagram came back in 40 s')) }, 40_000) })])
      if (value === undefined) throw new Error('the datagram channel ended')
      return { ms: Math.round(performance.now() - began), sent, from: `${value.address}:${String(value.port)}`, bytes: value.data.byteLength, sameId: value.data[0] === 0x4f && value.data[1] === 0x52, answers: ((value.data[6] ?? 0) << 8) | (value.data[7] ?? 0) }
    } finally {
      clearInterval(again)
      await reader.cancel().catch(() => {})
      await writer.close().catch(() => {})
    }
  },
  /** What the page's own storage holds: the client's database must not be in it. */
  liveStorage: async () => ({ databases: (await indexedDB.databases()).map((database) => database.name), local: localStorage.length }),
  /** What a Worker of the page reaches with the network Chromium gives it, and what the page's own sockets are refused. */
  liveRefused: async () => {
    const source = `const told = {}
      const socket = () => new Promise((resolve) => { try { const s = new WebSocket('wss://echo.websocket.org/'); s.onopen = () => resolve('reached'); s.onerror = () => resolve('refused') } catch (error) { resolve(String(error)) } })
      const main = async () => { told.fetch = await fetch('https://example.com/', { mode: 'no-cors' }).then(() => 'reached', (error) => String(error)); told.socket = await socket(); postMessage(told) }
      main()`
    const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })))
    const native = await new Promise((resolve) => { worker.onmessage = (event) => { resolve(event.data) }; setTimeout(() => { resolve('no answer') }, 20_000) })
    worker.terminate()
    const secure = async (address: string): Promise<string> => await codeOf(host.net!.connectSecure({ host: address, port: 443 }))
    return { native, loopback: await secure('127.0.0.1'), lan: await secure('192.168.1.1'), localName: await secure('localhost') }
  }
})
