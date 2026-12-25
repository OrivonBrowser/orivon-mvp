// The page's socket, server and datagram-socket objects, over the closures ../ports/ built. SERIALISED into the main
// world: it takes what it needs from the shared slot (./main-world-errors.ts makes it).

import type { SendRefusal, UdpSocket } from '../../contracts/handles.js'
import type { GroupOptions } from '../../contracts/index.js'
import type {
  MainWorldBridge, MainWorldDatagram, MainWorldServerBridge, MainWorldSocketBridge, MainWorldUdpBridge, OrivonLimits, SurfaceBuilders
} from './main-world-bridges.js'

// Type-only: the builders name the bridge's methods in their signatures and never receive it.
declare const bridge: MainWorldBridge

export function installSurfaceSockets (
  limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  'strict in the page'
  const builders = (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  const { toOrivonError, callRevived, pageClosed } = builders

  /** A secure socket's handshake facts as plain page properties. The certificate is frozen but its `raw`/`pubkey` bytes cannot be: a non-empty typed array refuses `Object.freeze`. */
  function handshakeFields (tls: NonNullable<MainWorldSocketBridge['tls']>): Record<string, unknown> {
    const cert = tls.peerCertificate
    return {
      authorized: tls.authorized,
      ...(tls.authorizationError === undefined ? {} : { authorizationError: tls.authorizationError }),
      alpnProtocol: tls.alpnProtocol,
      ...('servername' in tls ? { servername: tls.servername } : {}), // a listener's connection only: a connectSecure socket was told its own
      peerCertificate: cert === null ? null : Object.freeze({ ...cert, subject: Object.freeze({ ...cert.subject }), issuer: Object.freeze({ ...cert.issuer }) })
    }
  }

  function buildSocket (s: Awaited<ReturnType<typeof bridge.netConnect>>): unknown {
    let totalEnqueued = 0
    let consumedTotal = 0
    let readCancelled = false
    let readController: ReadableStreamDefaultController<Uint8Array>
    let writeController: WritableStreamDefaultController

    /** Errors both streams; one already settled stays as it is. */
    const cut = (error: Error): void => { for (const controller of [readController, writeController]) { try { controller.error(error) } catch { /* already settled */ } } }

    const readable = new ReadableStream<Uint8Array>({
      start (controller) {
        readController = controller
        s.onData((chunk) => {
          // A cancelled readable has no queue left -- credit dropped bytes at once so the peer is not stalled.
          if (readCancelled) { s.reportConsumed(chunk.byteLength); return }
          totalEnqueued += chunk.byteLength
          controller.enqueue(chunk)
        })
        s.onReadEnd((code, platformCode?: string) => {
          if (readCancelled) return
          // An abrupt read-end errors BOTH sides, not just this callback's own.
          if (code === undefined) controller.close()
          else cut(toOrivonError(code, platformCode === undefined ? {} : { platformCode }))
        })
      },
      cancel () { readCancelled = true },
      pull (controller) {
        // Bytes consumed since the last pull(), derived from desiredSize, never tracked separately -- README.md's Design notes.
        const desiredSize = controller.desiredSize ?? 0
        const queueSize = limits.readWindowBytes - desiredSize
        const consumedNow = totalEnqueued - queueSize
        const delta = consumedNow - consumedTotal
        if (delta > 0) {
          consumedTotal = consumedNow
          s.reportConsumed(delta)
        }
      }
    }, new ByteLengthQueuingStrategy({ highWaterMark: limits.readWindowBytes }))

    const writable = new WritableStream<Uint8Array>({
      start (controller) { writeController = controller },
      write: async (chunk) => { await callRevived(s.write(chunk)) },
      close: async () => { await callRevived(s.endWrite()) },
      abort: () => { s.abortWrite() }
    }, new ByteLengthQueuingStrategy({ highWaterMark: limits.writeWindowBytes }))

    s.onFatal((code) => { cut(toOrivonError(code)) })

    return Object.freeze({
      id: s.id, remoteAddress: s.remoteAddress, remotePort: s.remotePort, localAddress: s.localAddress, localPort: s.localPort,
      ...(s.tls === undefined ? {} : handshakeFields(s.tls)),
      readable, writable,
      closed: pageClosed(s.closed),
      close: async () => {
        await callRevived(s.close())
        // Reflects the closure on both streams -- error() is the closest WritableStream has to an externally-triggered close.
        try { readController.close() } catch { /* already closed or errored */ }
        try { writeController.error(toOrivonError('closed')) } catch { /* already settled */ }
      },
      setNoDelay: async (on: boolean) => { await callRevived(s.setNoDelay(on)) },
      setKeepAlive: async (on: boolean, initialDelayMs?: number) => { await callRevived(s.setKeepAlive(on, initialDelayMs)) },
      // Not writable.abort(), which waits for the write under way: that never ends while the other side does not read.
      reset: async () => { readCancelled = true; s.abortWrite(); cut(toOrivonError('reset')) }
    })
  }

  /** Builds the page's real `TcpServer` (contracts/handles.ts), the `connections` half of A114/d-0028, over the closures ../ports/server.ts built -- `pull()`'s `reportAccepted` invariant: README.md's Design notes. */
  function buildServer (s: Awaited<ReturnType<typeof bridge.netListen>>): unknown {
    let readController: ReadableStreamDefaultController<unknown>
    // Demand already sent is not taken back by a cancel: a connection that arrives afterwards has no reader, so it is closed.
    let unread = false

    const connections = new ReadableStream({
      start (controller) {
        readController = controller
        s.onConnection((socket) => {
          if (!unread) {
            try { controller.enqueue(buildSocket(socket)); return } catch { /* the stream is over */ }
          }
          callRevived(socket.close()).catch(() => {})
        })
        s.onReadEnd((code) => {
          if (code === undefined) {
            try { controller.close() } catch { /* already settled */ }
          } else {
            try { controller.error(toOrivonError(code)) } catch { /* already settled */ }
          }
        })
      },
      pull () { s.reportAccepted() },
      cancel () { unread = true }
    }, new CountQueuingStrategy({ highWaterMark: 0 }))

    return Object.freeze({
      id: s.id, localAddress: s.localAddress, localPort: s.localPort, connections,
      closed: pageClosed(s.closed),
      close: async () => {
        await callRevived(s.close())
        try { readController.close() } catch { /* already closed or errored */ }
      }
    })
  }

  function buildUdpSocket (u: Awaited<ReturnType<typeof bridge.netUdpBind>>): UdpSocket {
    let droppedInbound = 0
    let droppedOutbound = 0
    let readController: ReadableStreamDefaultController<MainWorldDatagram>
    let writeController: WritableStreamDefaultController
    let refusalController: ReadableStreamDefaultController<SendRefusal>

    // Enqueued but not yet drained, oldest first -- the broker's credit window is denominated in bytes too, and CountQueuingStrategy only recovers the queue's LENGTH from desiredSize.
    const queuedSizes: number[] = []
    let enqueued = 0
    let consumedTotal = 0

    u.onDropped((inbound, outbound) => {
      droppedInbound = inbound
      droppedOutbound = outbound
    })

    const readable = new ReadableStream<MainWorldDatagram>({
      start (controller) {
        readController = controller
        u.onDatagram((datagram) => {
          enqueued += 1
          queuedSizes.push(datagram.data.byteLength)
          controller.enqueue(datagram)
        })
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
          let bytes = 0
          for (const size of queuedSizes.splice(0, delta)) bytes += size
          u.reportConsumed(delta, bytes)
        }
      }
    }, new CountQueuingStrategy({ highWaterMark: limits.inboundDatagramWindow }))

    const writable = new WritableStream<MainWorldDatagram>({
      start (controller) { writeController = controller },
      // A broker-REFUSED datagram still resolves here, not rejects -- an out-of-grant peer is ordinary P2P traffic, reported via droppedOutbound instead (A87).
      write: async (datagram) => { await callRevived(u.send(datagram)) },
      close: async () => { await callRevived(u.close()) },
      abort: async () => { await callRevived(u.close()) }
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
      id: u.id, localAddress: u.localAddress, localPort: u.localPort, datagramTtl: true as const, readable, writable, refusals,
      joinGroup: async (group: string, options?: GroupOptions) => { await callRevived(u.joinGroup(group, options)) },
      leaveGroup: async (group: string, options?: GroupOptions) => { await callRevived(u.leaveGroup(group, options)) },
      setMulticastInterface: async (address: string) => { await callRevived(u.setMulticastInterface(address)) },
      setMulticastLoopback: async (on: boolean) => { await callRevived(u.setMulticastLoopback(on)) },
      // GETTERS, not values copied once -- README.md's Design notes.
      get droppedInbound () { return droppedInbound },
      get droppedOutbound () { return droppedOutbound },
      closed: pageClosed(u.closed),
      close: async () => {
        await callRevived(u.close())
        try { readController.close() } catch { /* already closed or errored */ }
        try { writeController.error(toOrivonError('closed')) } catch { /* already settled */ }
        try { refusalController.close() } catch { /* already closed or errored */ }
      }
    })
  }

  builders.buildSocket = buildSocket
  builders.buildServer = buildServer
  builders.buildUdpSocket = buildUdpSocket
}
