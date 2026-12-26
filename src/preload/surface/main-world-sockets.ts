// The page's socket and server objects, over the closures ../ports/ built, and `creditedReadable`, the read half a socket
// and the body of an `orivon.fetch` read are both built from. SERIALISED into the main world: it takes what it needs from
// the shared slot (./main-world-errors.ts makes it). The datagram socket is ./main-world-udp.ts's.

import type {
  CreditedRead, CreditedReadHooks, CreditedReadPort, MainWorldServerBridge, MainWorldSocketBridge, OrivonLimits, SurfaceBuilders
} from './main-world-bridges.js'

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

  // Captured here, at install: a page replacing the globals later changes nothing a stream built below is made of.
  const NativeReadableStream = ReadableStream
  const NativeByteLengthQueuingStrategy = ByteLengthQueuingStrategy

  function creditedReadable (port: CreditedReadPort, limits: Pick<OrivonLimits, 'readWindowBytes'>, hooks: CreditedReadHooks = {}): CreditedRead {
    let totalEnqueued = 0
    let consumedTotal = 0
    let readCancelled = false
    let settled = false
    let readController: ReadableStreamDefaultController<Uint8Array>
    function settle (): void {
      if (settled) return
      settled = true
      hooks.onSettled?.()
    }

    const readable = new NativeReadableStream<Uint8Array>({
      start (controller) {
        readController = controller
        port.onData((chunk) => {
          // A cancelled readable has no queue left -- credit dropped bytes at once so the peer is not stalled.
          if (readCancelled) { port.reportConsumed(chunk.byteLength); return }
          totalEnqueued += chunk.byteLength
          controller.enqueue(chunk)
        })
        port.onReadEnd((code, platformCode?: string) => {
          if (readCancelled) return
          if (code === undefined) {
            controller.close()
          } else {
            const error = toOrivonError(code, platformCode === undefined ? {} : { platformCode })
            controller.error(error)
            hooks.onError?.(error)
          }
          settle()
        })
      },
      cancel () {
        readCancelled = true
        // The bytes still queued are dropped too: uncredited, a full window stalls the sender.
        if (totalEnqueued > consumedTotal) port.reportConsumed(totalEnqueued - consumedTotal)
        hooks.onCancel?.()
        settle()
      },
      pull (controller) {
        // Bytes consumed since the last pull(), derived from desiredSize, never tracked separately -- README.md's Design notes.
        const desiredSize = controller.desiredSize ?? 0
        const queueSize = limits.readWindowBytes - desiredSize
        const consumedNow = totalEnqueued - queueSize
        const delta = consumedNow - consumedTotal
        if (delta > 0) {
          consumedTotal = consumedNow
          port.reportConsumed(delta)
        }
      }
    }, new NativeByteLengthQueuingStrategy({ highWaterMark: limits.readWindowBytes }))

    return {
      readable,
      close: () => {
        try { readController.close() } catch { /* already closed or errored */ }
        settle()
      },
      fail: (error) => {
        // What still arrives has no stream to go to.
        readCancelled = true
        try { readController.error(error) } catch { /* already settled */ }
        settle()
      }
    }
  }

  function buildSocket (s: MainWorldSocketBridge): unknown {
    let writeController: WritableStreamDefaultController

    const read = creditedReadable(s, limits, {
      // An abrupt read-end errors BOTH sides, not just this callback's own.
      onError: (error) => { try { writeController.error(error) } catch { /* already settled */ } }
    })
    const readable = read.readable

    const writable = new WritableStream<Uint8Array>({
      start (controller) { writeController = controller },
      write: async (chunk) => { await callRevived(s.write(chunk)) },
      close: async () => { await callRevived(s.endWrite()) },
      abort: () => { s.abortWrite() }
    }, new ByteLengthQueuingStrategy({ highWaterMark: limits.writeWindowBytes }))

    /** Errors both streams; one already settled stays as it is. */
    const cut = (error: Error): void => {
      read.fail(error)
      try { writeController.error(error) } catch { /* already settled */ }
    }
    s.onFatal((code) => { cut(toOrivonError(code)) })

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
        read.close()
        try { writeController.error(toOrivonError('closed')) } catch { /* already settled */ }
      },
      setNoDelay: async (on: boolean) => { await callRevived(s.setNoDelay(on)) },
      setKeepAlive: async (on: boolean, initialDelayMs?: number) => { await callRevived(s.setKeepAlive(on, initialDelayMs)) },
      // Not writable.abort(), which waits for the write under way: that never ends while the other side does not read.
      reset: async () => { s.abortWrite(); cut(toOrivonError('reset')) }
    })
  }

  /** Builds the page's real `TcpServer` (contracts/handles.ts), the `connections` half of A114/d-0028, over the closures ../ports/server.ts built -- `pull()`'s `reportAccepted` invariant: README.md's Design notes. */
  function buildServer (s: MainWorldServerBridge): unknown {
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

  builders.creditedReadable = creditedReadable
  builders.buildSocket = buildSocket
  builders.buildServer = buildServer
}
