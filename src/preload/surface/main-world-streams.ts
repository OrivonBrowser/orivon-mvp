// The stream builders: the three functions that turn a bridge's proxied socket, server and datagram closures into the
// page's real ReadableStream/WritableStream objects, and the builder of an `orivon.id.requestIdentity` handle. Split out of
// ./main-world-socket.ts, whose `installOrivon` is serialised whole and cannot import, and had no line budget left.
//
// Same constraint as that file: `installStreamBuilders` is handed to `contextBridge.executeInMainWorld` and
// re-evaluated in the main world from its source text, so everything it needs is declared INSIDE its body -- no free
// variables, no imports, no module-level consts. It leaves one function on `target` under
// Symbol.for('orivon.stream-builders'), and `installOrivon` takes it from there in the same synchronous preload turn
// (README.md's Design notes), so no page or extension script gets a turn while the slot exists.

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { SendRefusal, UdpSocket } from '../../contracts/handles.js'
import type { MainWorldBareWorkerBridge, MainWorldDatagram, MainWorldServerBridge, MainWorldSocketBridge, MainWorldUdpBridge, OrivonLimits } from './main-world-bridges.js'

/** What `makeStreamBuilders` needs from `installOrivon`: its error construction and its rejection revival. */
export interface StreamHelpers {
  toOrivonError: (code: OrivonErrorCode, options?: { message?: string, platformCode?: string }) => Error & { code: OrivonErrorCode, platformCode?: string }
  callRevived: <T>(promise: Promise<T>) => Promise<T>
  pageClosed: (closed: Promise<void>) => Promise<void>
}

/** What the identity handle takes from `installOrivon` when a handle is built: its caller guard, its safe reads, and the one call that reaches the code. */
export interface IdentityHelpers {
  guarded: <F extends (...args: never[]) => unknown>(fn: F) => F
  field: (value: unknown, key: PropertyKey) => unknown
  ownKeysOf: (value: object) => Array<string | symbol>
  isArray: (value: unknown) => boolean
  freeze: <T>(value: T) => T
  charCodeAt: (text: string, index: number) => number
  /** `NOSTR_0_1`'s function `fn`, revived: the rejection of a refused call carries its `code`. */
  callCode: (fn: string, args: unknown[]) => Promise<unknown>
}

/** The read half of a port `creditedReadable` turns into a stream: a socket's, or the body of an `orivon.fetch` read. */
export interface CreditedReadPort {
  readonly onData: (cb: (chunk: Uint8Array) => void) => void
  readonly onReadEnd: (cb: (code: OrivonErrorCode | undefined, platformCode?: string) => void) => void
  /** Bytes the stream's consumer has taken, so the sender may send that many more. */
  readonly reportConsumed: (bytesConsumed: number) => void
}

export interface CreditedReadHooks {
  /** Runs after the stream is errored by an abrupt end of the read, with the error it was errored with. */
  readonly onError?: (error: Error) => void
  /** Runs when the stream's consumer cancels it. */
  readonly onCancel?: () => void
  /** Runs once, when the stream reaches its end however it got there: the read ended, the consumer cancelled, or `close` or `fail` was called. */
  readonly onSettled?: () => void
}

export interface CreditedRead {
  readonly readable: ReadableStream<Uint8Array>
  /** Closes the stream for a close the page asked for; a stream already over stays as it is. */
  readonly close: () => void
  /** Errors the stream with `error`; a stream already over stays as it is. */
  readonly fail: (error: Error) => void
}

export type CreditedReadable = (port: CreditedReadPort, limits: Pick<OrivonLimits, 'readWindowBytes'>, hooks?: CreditedReadHooks) => CreditedRead

export interface StreamBuilders {
  /** A `ReadableStream` over `port`'s read half with the window `limits.readWindowBytes`, the one both a socket and an `orivon.fetch` body are built from. */
  creditedReadable: CreditedReadable
  buildSocket: (s: MainWorldSocketBridge) => unknown
  buildServer: (s: MainWorldServerBridge) => unknown
  buildUdpSocket: (u: MainWorldUdpBridge) => UdpSocket
  /** `orivon.bare.run`'s `BareWorker` (provisional) over a worker's four ports. */
  buildBareWorker: (w: MainWorldBareWorkerBridge) => unknown
  /** A frozen `IdentityHandle` over the functions of `NOSTR_0_1` the question granted: README.md's Design notes say what its calls and `closed` mean when the grant goes. */
  buildIdentity: (granted: { getPublicKey: boolean, signEvent: boolean }, helpers: IdentityHelpers) => object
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

      s.onFatal((code) => {
        const error = toOrivonError(code)
        read.fail(error)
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
          read.close()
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
            // The socket can go on delivering after its stream is over (a silent port, a reader that cancelled): nobody reads these, so they are dropped.
            try { controller.enqueue(datagram) } catch { /* already settled */ }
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

    let identities = 0
    const idError = (code: OrivonErrorCode, message: string): Error => toOrivonError(code, { message: `orivon.id: ${message}` })
    /** The 32 bytes of the lower-case hexadecimal key `NOSTR_0_1.getPublicKey` answers, or a refusal: nothing else becomes a key. */
    function keyBytes (answer: unknown, { field, charCodeAt }: IdentityHelpers): Uint8Array {
      const hex = field(answer, 'hex')
      const bytes = new Uint8Array(32)
      for (let i = 0; i < 64; i++) {
        const c = typeof hex === 'string' && hex.length === 64 ? charCodeAt(hex, i) : -1
        const digit = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : -1
        if (digit < 0) throw idError('unavailable', 'the Account gave no Nostr key')
        bytes[i >> 1] = i % 2 === 0 ? digit * 16 : (bytes[i >> 1] as number) + digit
      }
      return bytes
    }
    /** NIP-01's four fields in the module's spelling, from own data properties only; any other field is refused, so a page cannot name the key it signs as. */
    function identityEvent (event: unknown, { field, ownKeysOf, isArray }: IdentityHelpers): object {
      if (typeof event !== 'object' || event === null || isArray(event)) throw idError('invalid', 'an event must be an object')
      const keys = ownKeysOf(event)
      for (let i = 0; i < keys.length; i++) if (keys[i] !== 'created_at' && keys[i] !== 'kind' && keys[i] !== 'tags' && keys[i] !== 'content') throw idError('invalid', 'an event has only created_at, kind, tags and content')
      return { createdAt: field(event, 'created_at'), kind: field(event, 'kind'), tags: field(event, 'tags'), content: field(event, 'content') }
    }
    function buildIdentity (granted: { getPublicKey: boolean, signEvent: boolean }, helpers: IdentityHelpers): object {
      const { guarded, field, callCode, freeze } = helpers
      let ended: 'closed' | 'revoked' | undefined
      let resolveClosed = (): void => {}
      let rejectClosed = (_error: unknown): void => {}
      const closed = new Promise<void>((resolve, reject) => { resolveClosed = resolve; rejectClosed = reject })
      closed.catch(() => {})
      const revokedError = (): Error => idError('revoked', 'the grant behind this identity was withdrawn')
      function end (how: 'closed' | 'revoked'): void {
        if (ended !== undefined) return
        ended = how
        if (how === 'closed') resolveClosed(); else rejectClosed(revokedError())
      }
      /** A denial is the person's Reject or a grant taken away; getPublicKey asks nothing, so only the second can deny it, and asking for it again tells the two apart for a signature. */
      async function grantGone (fn: string): Promise<boolean> {
        if (fn === 'getPublicKey') return true
        if (!granted.getPublicKey) return false
        try { await callCode('getPublicKey', []); return false } catch (error) { return field(error, 'code') === 'denied' }
      }
      async function run (fn: 'getPublicKey' | 'signEvent', args: unknown[]): Promise<unknown> {
        if (ended !== undefined) throw ended === 'closed' ? idError('closed', 'this identity is closed') : revokedError()
        if (!granted[fn]) throw toOrivonError('denied')
        try {
          return await callCode(fn, args)
        } catch (error) {
          if (field(error, 'code') !== 'denied' || !(await grantGone(fn))) throw error
          end('revoked')
          throw revokedError()
        }
      }
      return freeze({
        __proto__: null,
        id: `identity-${++identities}`,
        kind: 'nostr',
        closed,
        close: guarded(async () => { end('closed') }),
        publicKey: guarded(async () => keyBytes(await run('getPublicKey', []), helpers)),
        signEvent: guarded(async (event: unknown) => {
          const signed = await run('signEvent', [identityEvent(event, helpers)])
          return { id: field(signed, 'id'), pubkey: field(signed, 'pubkey'), created_at: field(signed, 'createdAt'), kind: field(signed, 'kind'), tags: field(signed, 'tags'), content: field(signed, 'content'), sig: field(signed, 'sig') }
        })
      })
    }
    /** Each of the worker's four ports is `buildSocket`'s own stream building, the half of each that is never used simply idle; `closed`, `kill` and `exit` are the isolated world's own. */
    function buildBareWorker (w: MainWorldBareWorkerBridge): unknown {
      const streams = (s: MainWorldSocketBridge): { readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array> } => buildSocket(s) as { readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array> }
      const ipc = streams(w.ipc)
      return Object.freeze({
        id: w.id,
        readable: ipc.readable,
        writable: ipc.writable,
        stdin: streams(w.stdin).writable,
        stdout: streams(w.stdout).readable,
        stderr: streams(w.stderr).readable,
        closed: pageClosed(w.closed),
        close: async () => { await callRevived(w.close()) },
        kill: async (signal?: string) => await callRevived(w.kill(signal)),
        exit: async () => await callRevived(w.exit())
      })
    }

    return { creditedReadable, buildSocket, buildServer, buildUdpSocket, buildBareWorker, buildIdentity }
  }
  if (!Reflect.defineProperty(target, Symbol.for('orivon.stream-builders'), { value: makeStreamBuilders, writable: false, configurable: true, enumerable: false })) {
    throw new Error('orivon: the stream-builders slot is taken')
  }
}
