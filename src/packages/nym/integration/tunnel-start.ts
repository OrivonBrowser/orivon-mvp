// Brings one tunnel up: a Worker of its own, the page's relay for its connections, and the streams it opens. A gateway picked at random is
// sometimes slow or gone, and another pick is better than a longer wait, so a failed attempt is tried again under a new identity, up to
// three times. Ending the Worker ends the client, its memory, and the relay the Worker cannot close.
import type { MixPrivacyOptions } from '../settings.js'
import type { Tunnel, TcpStream, UdpChannel } from './instances.js'
import { serveRelay } from './relay-page.js'
import { scrubbed } from './scrub.js'
import type { PageNetwork } from './relay-page.js'
import type { RelayPort } from './relay-messages.js'
import type { FromTunnel, ToTunnel } from './tunnel-worker.js'

export const START_TIMEOUT_MS = 30_000
export const START_ATTEMPTS = 3

/** The part of a Worker this uses. */
export interface TunnelWorker {
  onmessage: ((event: MessageEvent) => void) | null
  onerror: ((event: { message?: string }) => void) | null
  postMessage: (message: ToTunnel, transfer?: Transferable[]) => void
  terminate: () => void
}

export interface TunnelStartDeps {
  readonly newWorker: () => TunnelWorker
  /** The client compiled once, shared by every Worker. */
  readonly compiled: () => Promise<WebAssembly.Module>
  /** Where the client's JavaScript is served. */
  readonly glue: string
  readonly network: PageNetwork
  readonly options: () => MixPrivacyOptions
  readonly newClientId: () => string
  readonly log?: boolean
  readonly startTimeoutMs?: number
  readonly startAttempts?: number
}

type Opened = Extract<FromTunnel, { type: 'connected' | 'bound' }>
type Ask = { readonly type: 'connect', readonly host: string, readonly port: number } | { readonly type: 'datagrams' }

const messageOf = (error: unknown): string => scrubbed(error instanceof Error ? error.message : String(error))

async function attempt (deps: TunnelStartDeps): Promise<Tunnel> {
  const module = await deps.compiled()
  const { port1, port2 } = new MessageChannel()
  const worker = deps.newWorker()
  const relay = serveRelay(port1 as unknown as RelayPort, deps.network)
  const waiting = new Map<number, { resolve: (message: Opened) => void, reject: (error: Error) => void }>()
  const open = new Set<(reason: Error) => void>()
  let ended = false
  const end = (): void => {
    if (ended) return
    ended = true
    worker.terminate()
    relay.close()
    // A Worker that was ended settles nothing it handed over, so what it carried is ended here.
    const gone = new Error('the tunnel was closed')
    for (const kill of [...open]) kill(gone)
    for (const asked of waiting.values()) asked.reject(gone)
    waiting.clear()
  }
  let last = 0
  const ask = async (message: Ask): Promise<Opened> => await new Promise<Opened>((resolve, reject) => {
    if (ended) { reject(new Error('the tunnel was closed')); return }
    const id = ++last
    waiting.set(id, { resolve, reject })
    worker.postMessage({ ...message, id } as ToTunnel)
  })
  const limit = deps.startTimeoutMs ?? START_TIMEOUT_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => { reject(new Error(`no gateway answered within ${String(Math.round(limit / 1000))} s`)) }, limit)
      worker.onerror = (event) => { reject(new Error(`the tunnel's Worker failed: ${event.message ?? 'unknown error'}`)) }
      worker.onmessage = (event) => {
        const message = event.data as FromTunnel
        if (message.type === 'ready') { resolve(); return }
        if (message.type === 'failed') { reject(new Error(message.message)); return }
        const asked = waiting.get(message.id)
        waiting.delete(message.id)
        if (message.type === 'refused') asked?.reject(Object.assign(new Error(message.message), message.code === undefined ? {} : { code: message.code }))
        else asked?.resolve(message)
      }
      worker.postMessage({ type: 'start', module, glue: deps.glue, relay: port2, clientId: deps.newClientId(), options: deps.options(), log: deps.log === true }, [port2])
    })
  } catch (error) {
    end()
    throw new Error(messageOf(error))
  } finally {
    clearTimeout(timer)
  }
  return {
    connectTcp: async (host, port) => {
      const opened = await ask({ type: 'connect', host, port })
      if (opened.type !== 'connected') throw new Error('the Worker answered with another kind of channel')
      return tracked<TcpStream>(opened, open)
    },
    bindUdp: async () => {
      const opened = await ask({ type: 'datagrams' })
      if (opened.type !== 'bound') throw new Error('the Worker answered with another kind of channel')
      return tracked<UdpChannel>(opened, open)
    },
    disconnect: async () => { end() }
  }
}

/** The two sides of `channel` as the page hands them on, ended with the tunnel: `open` holds how to end each while it is open. */
function tracked<T extends TcpStream | UdpChannel> (channel: { readonly readable: ReadableStream<unknown>, readonly writable: WritableStream<unknown> }, open: Set<(reason: Error) => void>): T {
  const through = new TransformStream<unknown, unknown>()
  const abort = new AbortController()
  const kill = (reason: Error): void => { abort.abort(reason) }
  open.add(kill)
  channel.readable.pipeTo(through.writable, { signal: abort.signal }).catch(() => {}).finally(() => { open.delete(kill) })
  return { readable: through.readable, writable: channel.writable } as unknown as T
}

export async function startTunnel (deps: TunnelStartDeps): Promise<Tunnel> {
  const attempts = deps.startAttempts ?? START_ATTEMPTS
  let last: unknown
  for (let tried = 0; tried < attempts; tried += 1) {
    try {
      return await attempt(deps)
    } catch (error) {
      last = error
    }
  }
  throw new Error(messageOf(last))
}
