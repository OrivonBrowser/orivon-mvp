// What a node's network is held to whatever it runs on: how many sockets, listeners and accepted connections it may have and how many answers a lookup
// returns, as a wrapper over any `SocketNet`, and the datagram rule of a node that asks a public resolver and nobody else. `node-net.ts` is the Node adapter
// with these rules and the address rules that stand in for grants; a node that runs in a package's page goes through the broker, where the grants are the
// address rules, and takes only these, over `socketNetOf(orivonIntegration.net)`.

import type { SocketNet } from '@orivon/shim/wasi-p2/addresses.js'
import type { Datagram, Handle, SendRefusal, TcpServer, TcpSocket, UdpSocket } from '../../contracts/index.js'
import { fail } from '../../broker/errors.js'
import { canonicalAddress, isPublicUnicast } from '../../broker/policy/address.js'

/** Sockets the node opens: its peers' connections and its resolver's datagram sockets. */
export const MAX_SOCKETS = 300
/** Connections accepted on its listeners, counted apart so that a read of its API never takes a peer's place. */
export const MAX_ACCEPTED = 128
export const MAX_LISTENERS = 4
export const MAX_ANSWERS = 64
/** The one port a datagram may be sent to: the Swarm node asks a public resolver for its bootnodes' records. */
export const DNS_PORT = 53
export const REFUSAL_QUEUE = 16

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
 * `net` held to `limits`: a connect or a datagram bind past the sockets limit, and a listen past the listeners limit, is refused `limit` before it reaches `net`; a connection
 * accepted past the accepted limit is closed at once; a lookup answers at most `limits.answers` addresses. A place is given back when its handle closes or ends, and when the
 * open that took it fails. Whatever `net` refuses it refuses as before: the grants are its own.
 */
export function limitNet (net: SocketNet, limits: NetLimits = NODE_NET_LIMITS): SocketNet {
  const sockets = new Budget(limits.sockets, 'sockets')
  const accepted = new Budget(limits.accepted, 'accepted connections')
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
    connect: async (options) => await counted(sockets, async () => await net.connect(options)),
    listen: async (options) => admitting(await counted(listeners, async () => await net.listen(options)), accepted),
    udpBind: async (options) => await counted(sockets, async () => await net.udpBind(options)),
    lookup: async (options) => (await net.lookup(options)).slice(0, limits.answers)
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
