// One mixnet tunnel, in a Worker of its own. The client keeps its state in the module instance and allows one tunnel per instance, so a
// tunnel is a Worker: the page ends the Worker and the instance, with its memory, is gone. The client's database is held in memory, so its
// keys and its registration with a gateway never reach the disk and end with the Worker, and its network is the page's (relay-worker.ts).
import 'fake-indexeddb/auto'
import type { RelayPort } from './relay-messages.js'
import { relayedNetwork } from './relay-worker.js'

/** What the client's glue exports that this Worker calls. */
interface MixnetClient {
  initSync: (input: { module: WebAssembly.Module }) => unknown
  main: () => void
  setupMixTunnel: (options: { clientId: string } & MixOptions) => Promise<unknown>
  connectTcp: (host: string, port: number) => Promise<MixTcp>
  bindUdp: () => Promise<MixUdp>
}

/** A stream through the mixnet: `read` gives null once the far end has closed, and `close` ends both directions. */
interface MixTcp {
  read: () => Promise<Uint8Array | null>
  write: (bytes: Uint8Array) => Promise<unknown>
  close: () => Promise<unknown>
}

/** A datagram socket through the mixnet. `close` does not wake a `recv` that is waiting. */
interface MixUdp {
  sendTo: (host: string, port: number, data: Uint8Array) => Promise<unknown>
  recv: (timeoutMs: number) => Promise<{ data: Uint8Array, host: string, port: number }>
  close: () => void
}

/** How much decoy traffic the tunnel sends. */
export interface MixOptions {
  readonly disablePoissonTraffic: boolean
  readonly disableCoverTraffic: boolean
}

export interface Datagram {
  readonly data: Uint8Array
  readonly address: string
  readonly port: number
}

export type ToTunnel =
  /** `module` is the client compiled once by the page, `glue` the address of its JavaScript, and `relay` the port its connections are asked for on. */
  | { readonly type: 'start', readonly module: WebAssembly.Module, readonly glue: string, readonly relay: MessagePort, readonly clientId: string, readonly options: MixOptions, readonly log: boolean }
  | { readonly type: 'connect', readonly id: number, readonly host: string, readonly port: number }
  | { readonly type: 'datagrams', readonly id: number }

export type FromTunnel =
  | { readonly type: 'ready' }
  | { readonly type: 'failed', readonly message: string }
  | { readonly type: 'connected', readonly id: number, readonly readable: ReadableStream<Uint8Array>, readonly writable: WritableStream<Uint8Array> }
  | { readonly type: 'bound', readonly id: number, readonly readable: ReadableStream<Datagram>, readonly writable: WritableStream<Datagram> }
  | { readonly type: 'refused', readonly id: number, readonly message: string }

/** How long one `recv` waits before the socket is looked at again, and how many may fail sooner than that before the channel is given up. */
const RECEIVE_SLICE_MS = 5_000
const MAX_RECEIVE_ERRORS = 5

const scope = self as unknown as { onmessage: ((event: MessageEvent) => void) | null, postMessage: (message: FromTunnel, transfer?: Transferable[]) => void }
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
let client: MixnetClient | undefined

async function start (message: Extract<ToTunnel, { type: 'start' }>): Promise<void> {
  // The client prints its progress, the gateway it registers with included.
  if (!message.log) console.log = console.info = console.debug = () => {}
  Object.assign(globalThis, relayedNetwork(message.relay as RelayPort))
  const found = await import(message.glue) as MixnetClient
  found.initSync({ module: message.module })
  found.main()
  await found.setupMixTunnel({ clientId: message.clientId, ...message.options })
  client = found
}

function streamsOf (tcp: MixTcp): { readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array> } {
  let closing: Promise<unknown> | undefined
  const close = async (): Promise<void> => { closing ??= tcp.close(); await closing }
  return {
    readable: new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        const chunk = await tcp.read()
        if (chunk === null) controller.close()
        else controller.enqueue(chunk)
      },
      cancel: close
    }),
    // The client cannot close one direction alone: closing the writable ends the reading too.
    writable: new WritableStream<Uint8Array>({ write: async (bytes) => { await tcp.write(bytes) }, close, abort: close })
  }
}

function datagramsOf (udp: MixUdp): { readable: ReadableStream<Datagram>, writable: WritableStream<Datagram> } {
  let open = true
  let errors = 0
  const close = (): void => {
    if (!open) return
    open = false
    udp.close()
  }
  return {
    readable: new ReadableStream<Datagram>({
      pull: async (controller) => {
        while (open) {
          const asked = performance.now()
          try {
            const { data, host, port } = await udp.recv(RECEIVE_SLICE_MS)
            errors = 0
            controller.enqueue({ data, address: host, port })
            return
          } catch (error) {
            // A wait that ran out is a quiet socket; one that failed sooner is a failure.
            if (performance.now() - asked < RECEIVE_SLICE_MS / 2 && ++errors >= MAX_RECEIVE_ERRORS) { close(); throw error }
          }
        }
        controller.close()
      },
      cancel: close
    }),
    writable: new WritableStream<Datagram>({ write: async ({ data, address, port }) => { await udp.sendTo(address, port, data) }, close, abort: close })
  }
}

async function serve (message: Exclude<ToTunnel, { type: 'start' }>): Promise<void> {
  if (client === undefined) throw new Error('the tunnel is not up')
  if (message.type === 'connect') {
    const streams = streamsOf(await client.connectTcp(message.host, message.port))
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
    serve(message).catch((error: unknown) => { scope.postMessage({ type: 'refused', id: message.id, message: messageOf(error) }) })
  }
}
