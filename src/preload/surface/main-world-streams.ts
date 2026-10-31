// The stream builders: the three functions that turn a bridge's proxied socket, server and datagram closures into the
// page's real ReadableStream/WritableStream objects. Split out of ./main-world-socket.ts, whose `installOrivon` is
// serialised whole and cannot import, and had no line budget left.
//
// Same constraint as that file: `installStreamBuilders` is handed to `contextBridge.executeInMainWorld` and
// re-evaluated in the main world from its source text, so everything it needs is declared INSIDE its body -- no free
// variables, no imports, no module-level consts. It leaves one function on `target` under
// Symbol.for('orivon.stream-builders'), and `installOrivon` takes it from there in the same synchronous preload turn
// (README.md's Design notes), so no page or extension script gets a turn while the slot exists.

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { SendRefusal, UdpSocket } from '../../contracts/handles.js'
import type { MainWorldDatagram, MainWorldServerBridge, MainWorldSocketBridge, MainWorldUdpBridge, OrivonLimits } from './main-world-bridges.js'

/** What `makeStreamBuilders` needs from `installOrivon`: its error construction and its rejection revival. */
export interface StreamHelpers {
  toOrivonError: (code: OrivonErrorCode, options?: { message?: string, platformCode?: string }) => Error & { code: OrivonErrorCode, platformCode?: string }
  callRevived: <T>(promise: Promise<T>) => Promise<T>
  pageClosed: (closed: Promise<void>) => Promise<void>
}

export interface StreamBuilders {
  buildSocket: (s: MainWorldSocketBridge) => unknown
  buildServer: (s: MainWorldServerBridge) => unknown
  buildUdpSocket: (u: MainWorldUdpBridge) => UdpSocket
}

export type MakeStreamBuilders = (helpers: StreamHelpers, limits: OrivonLimits) => StreamBuilders

export function installStreamBuilders (
  target: object = typeof window === 'undefined' ? {} : window
): void {
  function makeStreamBuilders ({ toOrivonError, callRevived, pageClosed }: StreamHelpers, limits: OrivonLimits): StreamBuilders {
    /** A secure socket's handshake facts as plain page properties. The certificate is frozen but its `raw`/`pubkey` bytes cannot be: a non-empty typed array refuses `Object.freeze`. */
    function handshakeFields (tls: NonNullable<MainWorldSocketBridge['tls']>): Record<string, unknown> {
      const cert = tls.peerCertificate
      return {
        authorized: tls.authorized,
        ...(tls.authorizationError === undefined ? {} : { authorizationError: tls.authorizationError }),
        alpnProtocol: tls.alpnProtocol,
        peerCertificate: cert === null ? null : Object.freeze({ ...cert, subject: Object.freeze({ ...cert.subject }), issuer: Object.freeze({ ...cert.issuer }) })
      }
    }

    function buildSocket (s: MainWorldSocketBridge): unknown {
      let totalEnqueued = 0
      let consumedTotal = 0
      let readCancelled = false
      let readController: ReadableStreamDefaultController<Uint8Array>
      let writeController: WritableStreamDefaultController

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
            if (code === undefined) {
              controller.close()
            } else {
              // An abrupt read-end errors BOTH sides, not just this callback's own.
              const error = toOrivonError(code, platformCode === undefined ? {} : { platformCode })
              controller.error(error)
              try { writeController.error(error) } catch { /* already settled */ }
            }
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

      s.onFatal((code) => {
        const error = toOrivonError(code)
        try { readController.error(error) } catch { /* already settled */ }
        try { writeController.error(error) } catch { /* already settled */ }
      })

      return Object.freeze({
        id: s.id,
        remoteAddress: s.remoteAddress,
        remotePort: s.remotePort,
        localAddress: s.localAddress,
        localPort: s.localPort,
        ...(s.tls === undefined ? {} : handshakeFields(s.tls)),
        readable,
        writable,
        closed: pageClosed(s.closed),
        close: async () => {
          await callRevived(s.close())
          // Reflects the closure on both streams -- error() is the closest WritableStream has to an externally-triggered close.
          try { readController.close() } catch { /* already closed or errored */ }
          try { writeController.error(toOrivonError('closed')) } catch { /* already settled */ }
        },
        setNoDelay: async (on: boolean) => { await callRevived(s.setNoDelay(on)) },
        setKeepAlive: async (on: boolean, initialDelayMs?: number) => { await callRevived(s.setKeepAlive(on, initialDelayMs)) }
      })
    }

    /** Builds the page's real `TcpServer` (contracts/handles.ts), the `connections` half of A114/d-0028, over the closures ../ports/server.ts built -- `pull()`'s `reportAccepted` invariant: README.md's Design notes. */
    function buildServer (s: MainWorldServerBridge): unknown {
      let readController: ReadableStreamDefaultController<unknown>

      const connections = new ReadableStream({
        start (controller) {
          readController = controller
          s.onConnection((socket) => { controller.enqueue(buildSocket(socket)) })
          s.onReadEnd((code) => {
            if (code === undefined) {
              try { controller.close() } catch { /* already settled */ }
            } else {
              try { controller.error(toOrivonError(code)) } catch { /* already settled */ }
            }
          })
        },
        pull () {
          s.reportAccepted()
        }
      }, new CountQueuingStrategy({ highWaterMark: 0 }))

      return Object.freeze({
        id: s.id,
        localAddress: s.localAddress,
        localPort: s.localPort,
        connections,
        closed: pageClosed(s.closed),
        close: async () => {
          await callRevived(s.close())
          try { readController.close() } catch { /* already closed or errored */ }
        }
      })
    }

    function buildUdpSocket (u: MainWorldUdpBridge): UdpSocket {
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
        id: u.id,
        localAddress: u.localAddress,
        localPort: u.localPort,
        readable,
        writable,
        refusals,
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
    return { buildSocket, buildServer, buildUdpSocket }
  }
  if (!Reflect.defineProperty(target, Symbol.for('orivon.stream-builders'), { value: makeStreamBuilders, writable: false, configurable: true, enumerable: false })) {
    throw new Error('orivon: the stream-builders slot is taken')
  }
}
