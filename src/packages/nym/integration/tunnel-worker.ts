// One mixnet tunnel, in a Worker of its own. The client keeps its state in the module instance and allows one tunnel per instance, so a
// tunnel is a Worker: the page ends the Worker and the instance, with its memory, is gone. The client's database is held in memory, so its
// keys and its registration with a gateway never reach the disk and end with the Worker, and its network is the page's (relay-worker.ts).
import 'fake-indexeddb/auto'
import type { MixPrivacyOptions } from '../settings.js'
import { connectError, createResolver } from './dns.js'
import type { Resolver } from './dns.js'
import type { RelayPort } from './relay-messages.js'
import { relayedNetwork } from './relay-worker.js'
import { datagramsOf, streamsOf } from './streams.js'
import type { Datagram, MixTcp, MixUdp } from './streams.js'

/** What the client's glue exports that this Worker calls. */
interface MixnetClient {
  initSync: (input: { module: WebAssembly.Module }) => unknown
  main: () => void
  setupMixTunnel: (options: { clientId: string } & MixPrivacyOptions) => Promise<unknown>
  connectTcp: (host: string, port: number) => Promise<MixTcp>
  bindUdp: () => Promise<MixUdp>
}

export type ToTunnel =
  /** `module` is the client compiled once by the page, `glue` the address of its JavaScript, and `relay` the port its connections are asked for on. */
  | { readonly type: 'start', readonly module: WebAssembly.Module, readonly glue: string, readonly relay: MessagePort, readonly clientId: string, readonly options: MixPrivacyOptions, readonly log: boolean }
  | { readonly type: 'connect', readonly id: number, readonly host: string, readonly port: number }
  | { readonly type: 'datagrams', readonly id: number }

export type FromTunnel =
  | { readonly type: 'ready' }
  | { readonly type: 'failed', readonly message: string }
  | { readonly type: 'connected', readonly id: number, readonly readable: ReadableStream<Uint8Array>, readonly writable: WritableStream<Uint8Array> }
  | { readonly type: 'bound', readonly id: number, readonly readable: ReadableStream<Datagram>, readonly writable: WritableStream<Datagram> }
  /** `code` as a tunnel opener rejects (`notFound`, `reset`): the far end, not the tunnel. Left out, the tunnel carried nothing. */
  | { readonly type: 'refused', readonly id: number, readonly message: string, readonly code?: 'notFound' | 'reset' }

const scope = self as unknown as { onmessage: ((event: MessageEvent) => void) | null, postMessage: (message: FromTunnel, transfer?: Transferable[]) => void }
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
let running: { readonly client: MixnetClient, readonly resolver: Resolver } | undefined

async function start (message: Extract<ToTunnel, { type: 'start' }>): Promise<void> {
  // The client prints its progress, the gateway it registers with included.
  if (!message.log) console.log = console.info = console.debug = () => {}
  Object.assign(globalThis, relayedNetwork(message.relay as RelayPort))
  const client = await import(message.glue) as MixnetClient
  client.initSync({ module: message.module })
  client.main()
  await client.setupMixTunnel({ clientId: message.clientId, ...message.options })
  running = { client, resolver: createResolver({ bind: async () => await client.bindUdp() }) }
}

async function serve (message: Exclude<ToTunnel, { type: 'start' }>): Promise<void> {
  if (running === undefined) throw new Error('the tunnel is not up')
  const { client, resolver } = running
  if (message.type === 'connect') {
    // The name is looked up inside the tunnel, so the client is given an address: it never looks one up itself.
    const address = await resolver.resolve(message.host).catch((error: unknown) => { throw connectError(error, 'lookup') })
    const tcp = await client.connectTcp(address, message.port).catch((error: unknown) => { throw connectError(error, 'connect') })
    const streams = streamsOf(tcp)
    scope.postMessage({ type: 'connected', id: message.id, ...streams }, [streams.readable, streams.writable])
  } else {
    const streams = datagramsOf(await client.bindUdp())
    scope.postMessage({ type: 'bound', id: message.id, ...streams }, [streams.readable, streams.writable])
  }
}

scope.onmessage = (event) => {
  const message = event.data as ToTunnel
  if (message.type === 'start') {
    start(message).then(() => { scope.postMessage({ type: 'ready' }) }, (error: unknown) => { scope.postMessage({ type: 'failed', message: messageOf(error) }) })
  } else {
    serve(message).catch((error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code
      scope.postMessage({ type: 'refused', id: message.id, message: messageOf(error), ...(code === 'notFound' || code === 'reset' ? { code } : {}) })
    })
  }
}
