// `orivon.net.udpBind`'s socket, built in the page's main world. SERIALISED like ./main-world-socket.ts's `installOrivon`,
// and under the same rule: every helper is declared INSIDE the function, with no free variable and no import but types. It
// runs just before ./main-world-streams.ts's `installStreamBuilders`, which takes what is left in the slot and removes it,
// both before any script of the page.

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { SendRefusal, UdpSocket } from '../../contracts/handles.js'
import type { MainWorldDatagram, MainWorldUdpBridge, OrivonLimits } from './main-world-bridges.js'

/** What `installStreamBuilders` was handed: one copy of how the page sees an error. */
export interface MainWorldErrors {
  readonly toOrivonError: (code: OrivonErrorCode, options?: { message?: string, platformCode?: string }) => Error
  readonly callRevived: <T>(promise: Promise<T>) => Promise<T>
  readonly pageClosed: (closed: Promise<void>) => Promise<void>
}

export type BuildUdpSocket = (u: MainWorldUdpBridge, errors: MainWorldErrors) => UdpSocket

export function installUdpSockets (limits: OrivonLimits, target: object = typeof window === 'undefined' ? {} : window): void {
  /**
   * Calls `run` once whatever was asked for in this turn has gone quiet: no `ask` for QUIET_HOPS microtasks. A stream hands
   * over one chunk every few microtasks, so what a page writes or reads in one go is one `run`, and since all of it happens
   * before the turn ends, nothing waits for a timer or for another task.
   */
  const QUIET_HOPS = 16
  function onceQuiet (run: () => void): () => void {
    let asked = 0
    let waiting = false
    const wait = (seen: number, hops: number): void => {
      if (seen === asked && hops === QUIET_HOPS) {
        waiting = false
        run()
        return
      }
      const now = asked
      queueMicrotask(() => { wait(now, now === seen ? hops + 1 : 0) })
    }
    return () => {
      asked += 1
      if (waiting) return
      waiting = true
      wait(asked, 0)
    }
  }

  /**
   * What the page writes to a UDP socket, gathered into the batches of src/shared/datagram-batch.ts, whose format this
   * writes and `unpackInto` reads (this function can import neither end). Each datagram's bytes are copied as it is written,
   * so the page may use its buffer again once `write` resolves.
   */
  function gatherSends (u: MainWorldUdpBridge, callRevived: MainWorldErrors['callRevived']): { write: (datagram: MainWorldDatagram) => Promise<void> | undefined, flush: () => void } {
    const MOST_BYTES = 60 * 1024
    const MOST_COUNT = 64
    const staged = new Uint8Array(6 + 65507)
    const view = new DataView(staged.buffer)
    let used = 0
    let count = 0
    let peers: string[] = []
    let room = limits.outboundDatagramWindow
    let waiting: Array<() => void> = []

    const flush = (): void => {
      if (count === 0) return
      const [data, to, many] = [staged.slice(0, used), peers, count]
      used = 0
      count = 0
      peers = []
      u.sendMany(data, to, many)
    }
    const flushSoon = onceQuiet(flush)

    u.onSettled((settled) => {
      room = Math.min(limits.outboundDatagramWindow, room + settled)
      const woken = waiting
      waiting = []
      for (const wake of woken) wake()
    })

    /** Whether the format can say it. What it cannot goes alone, for the broker to refuse by its own rules. */
    const fits = ({ data, address, port, ttl }: MainWorldDatagram): boolean =>
      data instanceof Uint8Array && data.byteLength <= 65507 && typeof address === 'string' && address.length > 0 && address.length <= 253 &&
      Number.isInteger(port) && port > 0 && port <= 65535 && (ttl === undefined || (Number.isInteger(ttl) && ttl > 0 && ttl <= 255))

    const alone = async (datagram: MainWorldDatagram): Promise<void> => {
      flush()
      room -= 1
      try {
        await callRevived(u.send(datagram))
      } catch (error) {
        room += 1 // never posted, so nothing will settle it
        throw error
      }
    }

    const write = (datagram: MainWorldDatagram): Promise<void> | undefined => {
      if (room <= 0) {
        flush()
        return new Promise<void>((resolve) => { waiting.push(resolve) }).then(async () => { await write(datagram) })
      }
      if (!fits(datagram)) return alone(datagram)
      const { data, address, port, ttl } = datagram
      const length = data.byteLength
      if (used > 0 && used + 6 + length > MOST_BYTES) flush()
      let peer = peers.indexOf(address)
      if (peer === -1) peer = peers.push(address) - 1
      view.setUint16(used, length)
      view.setUint16(used + 2, port)
      staged[used + 4] = ttl ?? 0
      staged[used + 5] = peer
      staged.set(data, used + 6)
      used += 6 + length
      count += 1
      room -= 1
      if (count === MOST_COUNT) flush(); else flushSoon()
      return undefined
    }
    return { write, flush }
  }

  /** Hands each datagram of a batch to `each`, with bytes of its own: the page may keep one, or transfer it. */
  function unpackInto (data: Uint8Array, peers: readonly string[], each: (datagram: MainWorldDatagram) => void): void {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    for (let at = 0; at < data.byteLength;) {
      const end = at + 6 + view.getUint16(at)
      const address = peers[data[at + 5] as number] as string
      each({ data: data.slice(at + 6, end), address, port: view.getUint16(at + 2), family: address.includes(':') ? 'IPv6' : 'IPv4' })
      at = end
    }
  }

  function buildUdpSocket (u: MainWorldUdpBridge, { toOrivonError, callRevived, pageClosed }: MainWorldErrors): UdpSocket {
    let droppedInbound = 0
    let droppedOutbound = 0
    let readController: ReadableStreamDefaultController<MainWorldDatagram>
    let writeController: WritableStreamDefaultController
    let refusalController: ReadableStreamDefaultController<SendRefusal>

    // Enqueued but not yet drained, oldest first -- the broker's credit window is denominated in bytes too, and CountQueuingStrategy only recovers the queue's LENGTH from desiredSize.
    const queuedSizes: number[] = []
    let enqueued = 0
    let consumedTotal = 0
    let unreported = 0
    let unreportedBytes = 0
    const sends = gatherSends(u, callRevived)
    const reportSoon = onceQuiet(() => {
      const [datagrams, bytes] = [unreported, unreportedBytes]
      unreported = 0
      unreportedBytes = 0
      u.reportConsumed(datagrams, bytes)
    })

    u.onDropped((inbound, outbound) => {
      droppedInbound = inbound
      droppedOutbound = outbound
    })

    const readable = new ReadableStream<MainWorldDatagram>({
      start (controller) {
        readController = controller
        const arrived = (datagram: MainWorldDatagram): void => {
          enqueued += 1
          queuedSizes.push(datagram.data.byteLength)
          // The socket can go on delivering after its stream is over (a silent port, a reader that cancelled): nobody reads these, so they are dropped.
          try { controller.enqueue(datagram) } catch { /* already settled */ }
        }
        u.onDatagram(arrived)
        u.onDatagrams((data, peers) => { unpackInto(data, peers, arrived) })
        u.onReadEnd((code) => {
          if (code === undefined) {
            try { controller.close() } catch { /* already settled */ }
            try { refusalController.close() } catch { /* already settled */ }
          } else {
            const error = toOrivonError(code)
            try { controller.error(error) } catch { /* already settled */ }
            try { writeController.error(error) } catch { /* already settled */ }
            try { refusalController.error(error) } catch { /* already settled */ }
          }
        })
      },
      pull (controller) {
        // Same derivation as buildSocket's pull() (README.md's Design notes), counted rather than measured.
        const desiredSize = controller.desiredSize ?? 0
        const queueLength = limits.inboundDatagramWindow - desiredSize
        const delta = (enqueued - queueLength) - consumedTotal
        if (delta > 0) {
          consumedTotal += delta
          unreported += delta
          for (const size of queuedSizes.splice(0, delta)) unreportedBytes += size
          reportSoon()
        }
      }
    }, new CountQueuingStrategy({ highWaterMark: limits.inboundDatagramWindow }))

    const writable = new WritableStream<MainWorldDatagram>({
      start (controller) { writeController = controller },
      // A broker-REFUSED datagram still resolves here, not rejects -- an out-of-grant peer is ordinary P2P traffic, reported via droppedOutbound instead (A87).
      write: (datagram) => sends.write(datagram),
      close: async () => { sends.flush(); await callRevived(u.close()) },
      abort: async () => { sends.flush(); await callRevived(u.close()) }
    }, new CountQueuingStrategy({ highWaterMark: limits.outboundDatagramWindow }))

    // Fed by u.onRefusal (A87): a refused destination is ordinary P2P traffic, reported here rather than by rejecting `writable`'s sink -- credit-window reasoning: README.md's Design notes.
    const refusals = new ReadableStream<SendRefusal>({
      start (controller) {
        refusalController = controller
        u.onRefusal((refusal) => {
          if ((controller.desiredSize ?? 0) <= 0) return
          controller.enqueue(refusal)
        })
      }
    }, new CountQueuingStrategy({ highWaterMark: limits.outboundDatagramWindow }))

    u.onFatal((code) => {
      const error = toOrivonError(code)
      try { readController.error(error) } catch { /* already settled */ }
      try { writeController.error(error) } catch { /* already settled */ }
      try { refusalController.error(error) } catch { /* already settled */ }
    })

    return Object.freeze({
      id: u.id, localAddress: u.localAddress, localPort: u.localPort, readable, writable, refusals,
      // GETTERS, not values copied once -- README.md's Design notes.
      get droppedInbound () { return droppedInbound },
      get droppedOutbound () { return droppedOutbound },
      closed: pageClosed(u.closed),
      close: async () => {
        sends.flush()
        await callRevived(u.close())
        try { readController.close() } catch { /* already closed or errored */ }
        try { writeController.error(toOrivonError('closed')) } catch { /* already settled */ }
        try { refusalController.close() } catch { /* already closed or errored */ }
      }
    })
  }

  Object.defineProperty(target, Symbol.for('orivon.internal-udp'), { value: buildUdpSocket, writable: false, configurable: true, enumerable: false })
}
