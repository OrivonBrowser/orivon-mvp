// What a node's network is held to whatever it runs on: how many sockets, listeners and accepted connections it may have and how many answers a lookup
// returns, as a wrapper over any `SocketNet`, and the datagram rule of a node that asks a public resolver and nobody else. A node runs in a package's page and
// goes through the broker, where the grants decide which addresses, ports and scopes it may reach; it takes only these rules, over `socketNetOf(orivonIntegration.net)`.

import type { SocketNet } from 'orivon-shim/wasi-p2/addresses.js'
import type { Datagram, Handle, SendRefusal, TcpServer, TcpSocket, UdpSocket } from '../../contracts/index.js'
import { fail } from '../../broker/errors.js'
import { canonicalAddress, isPublicUnicast } from '../../broker/policy/address.js'

/** Sockets the node opens: its peers' connections and its resolver's datagram sockets. */
export const MAX_SOCKETS = 300
/**
 * Connections accepted on one listener. Each listener counts its own, apart from the others and from the sockets the node opens: a peer on a published port never takes a place
 * of the node's API, nor a read of the API a peer's.
 */
export const MAX_ACCEPTED = 128
export const MAX_LISTENERS = 4
export const MAX_ANSWERS = 64
/** The one port a datagram may be sent to: a node asks a public resolver for its bootnodes' records. */
export const DNS_PORT = 53
export const REFUSAL_QUEUE = 16
/** How long after its first dial of a peer a node that reached none says so: before a page that waits for it gives up, and long enough for a slow line. */
export const NO_PEER_AFTER_MS = 10_000
/** The ports of the web and of DNS: a connection there is a server's, not a peer's. */
const SERVER_PORTS: ReadonlySet<number> = new Set([53, 80, 443])

export interface NetLimits {
  readonly sockets: number
  readonly accepted: number
  readonly listeners: number
  readonly answers: number
}

export const NODE_NET_LIMITS: NetLimits = { sockets: MAX_SOCKETS, accepted: MAX_ACCEPTED, listeners: MAX_LISTENERS, answers: MAX_ANSWERS }

export class Budget {
  #open = 0
  constructor (private readonly limit: number, private readonly what: string) {}

  /** Counts one more; the function it returns gives it back, once. */
  take (): () => void {
    if (this.#open >= this.limit) throw fail('limit', `the node already holds ${String(this.limit)} ${this.what}`)
    this.#open += 1
    let given = false
    return () => {
      if (given) return
      given = true
      this.#open -= 1
    }
  }
}

/** Gives `release` back when the handle ends, however it ends. */
function holding (handle: Handle, release: () => void): void {
  handle.closed.then(release, release)
}

/** `server` with each connection it accepts counted in `accepted`; one past the limit is closed at once and never reaches the reader. */
function admitting (server: TcpServer, accepted: Budget): TcpServer {
  const reader = server.connections.getReader()
  const connections = new ReadableStream<TcpSocket>({
    async pull (controller) {
      for (;;) {
        let next: ReadableStreamReadResult<TcpSocket>
        try {
          next = await reader.read()
        } catch (error) {
          controller.error(error)
          return
        }
        if (next.done) {
          controller.close()
          return
        }
        let release: () => void
        try {
          release = accepted.take()
        } catch {
          await next.value.close().catch(() => {})
          continue
        }
        holding(next.value, release)
        controller.enqueue(next.value)
        return
      }
    },
    async cancel (reason) { await reader.cancel(reason) }
  }, { highWaterMark: 0 })
  return { id: server.id, closed: server.closed, close: async () => { await server.close() }, connections, localAddress: server.localAddress, localPort: server.localPort }
}

/**
 * `socket`, sending what the node writes at once, as a node built for this computer asks of every connection it opens. Left as the system makes it, a small write waits until the
 * one before it is acknowledged, so each request a node sends its peer behind another costs one more round trip. WASI has no such option, and its C library drops the node's own
 * request for it without a word, so it is asked for here. A connection that cannot be told works all the same.
 */
function sendingAtOnce (socket: TcpSocket): TcpSocket {
  void socket.setNoDelay(true).catch(() => {}) // orivon:floating-ok -- the node may write before it is answered
  return socket
}

/**
 * `net` held to `limits`: a connect or a datagram bind past the sockets limit, and a listen past the listeners limit, is refused `limit` before it reaches `net`; a connection
 * accepted past its listener's accepted limit is closed at once; a lookup answers at most `limits.answers` addresses. A place is given back when its handle closes or ends, and when the
 * open that took it fails. Whatever `net` refuses it refuses as before: the grants are its own. Each connection the node opens sends at once (`sendingAtOnce`).
 */
export function limitNet (net: SocketNet, limits: NetLimits = NODE_NET_LIMITS): SocketNet {
  const sockets = new Budget(limits.sockets, 'sockets')
  const listeners = new Budget(limits.listeners, 'listeners')
  /** Takes a place of `budget` for the handle `open` makes, and gives it back if making it fails. */
  async function counted<T extends Handle> (budget: Budget, open: () => Promise<T>): Promise<T> {
    const release = budget.take()
    try {
      const handle = await open()
      holding(handle, release)
      return handle
    } catch (error) {
      release()
      throw error
    }
  }
  return {
    ...(net.bindSource === undefined ? {} : { bindSource: net.bindSource }),
    connect: async (options) => sendingAtOnce(await counted(sockets, async () => await net.connect(options))),
    listen: async (options) => admitting(await counted(listeners, async () => await net.listen(options)), new Budget(limits.accepted, 'accepted connections')),
    udpBind: async (options) => await counted(sockets, async () => await net.udpBind(options)),
    lookup: async (options) => (await net.lookup(options)).slice(0, limits.answers)
  }
}

/**
 * `net`, telling `said` true once when two peers at least were dialled and none opened `NO_PEER_AFTER_MS` after the first, as on a network or behind a proxy that lets out only the web, and
 * false when one opens after that. No cause is claimed: a network with no connection at all looks the same from here.
 */
export function watchPeers (net: SocketNet, said: (noneReached: boolean) => void): SocketNet {
  let tries = 0
  let reached = false
  let told = false
  return {
    ...net,
    connect: async (options) => {
      if (SERVER_PORTS.has(options.port)) return await net.connect(options)
      tries += 1
      if (tries === 1) setTimeout(() => { if (!reached && tries > 1) { told = true; said(true) } }, NO_PEER_AFTER_MS)
      const socket = await net.connect(options)
      reached = true
      if (told) { told = false; said(false) }
      return socket
    }
  }
}

/** The canonical address a datagram to or from the resolver port may use, or null: a public unicast address, on port 53. */
export function dnsPeer (address: string, port: number): string | null {
  const canonical = canonicalAddress(address)
  return port !== DNS_PORT || canonical === null || !isPublicUnicast(canonical) ? null : canonical
}

/** `source`'s datagrams, less those not from a public resolver address on port 53; each is counted in `dropped`. */
export function fromResolversOnly (source: ReadableStream<Datagram>, dropped: { count: number }): ReadableStream<Datagram> {
  const reader = source.getReader()
  return new ReadableStream<Datagram>({
    async pull (controller) {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) { controller.close(); return }
        if (dnsPeer(value.address, value.port) !== null) { controller.enqueue(value); return }
        dropped.count += 1
      }
    },
    async cancel (reason) { await reader.cancel(reason) }
  }, { highWaterMark: 0 })
}

/**
 * `socket` as a node that asks a public resolver and nobody else may use it: a datagram to, or from, anything but a public unicast address on port 53 is dropped and counted,
 * a send to one is also refused on `refusals`, and what is sent goes as the canonical address that was checked.
 */
export function resolversOnly (socket: UdpSocket): UdpSocket {
  let refusalQueue: ReadableStreamDefaultController<SendRefusal> | undefined
  let droppedOutbound = 0
  const refusedInbound = { count: 0 }
  const writer = socket.writable.getWriter()
  const refusals = new ReadableStream<SendRefusal>({ start (controller) { refusalQueue = controller } }, { highWaterMark: REFUSAL_QUEUE })
  const forward = async (): Promise<void> => {
    const reader = socket.refusals.getReader()
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true as const, value: undefined }))
      if (done) return
      if ((refusalQueue?.desiredSize ?? 0) > 0) refusalQueue?.enqueue(value)
    }
  }
  forward().catch((error: unknown) => { console.error('[node-net-policy] passing the socket\'s refusals on failed:', error) })
  return {
    id: socket.id,
    closed: socket.closed,
    close: async () => { await socket.close() },
    readable: fromResolversOnly(socket.readable, refusedInbound),
    writable: new WritableStream<Datagram>({
      async write (datagram) {
        const peer = dnsPeer(datagram.address, datagram.port)
        if (peer === null) {
          droppedOutbound += 1
          if ((refusalQueue?.desiredSize ?? 0) > 0) refusalQueue?.enqueue({ address: datagram.address, port: datagram.port, code: 'denied' })
          return
        }
        await writer.write({ ...datagram, address: peer })
      },
      async close () { await writer.close() },
      async abort (reason) { await writer.abort(reason) }
    }),
    localAddress: socket.localAddress,
    localPort: socket.localPort,
    get droppedInbound () { return socket.droppedInbound + refusedInbound.count },
    get droppedOutbound () { return socket.droppedOutbound + droppedOutbound },
    refusals
  }
}
