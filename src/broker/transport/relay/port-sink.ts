import type { OrivonErrorCode } from '../../../contracts/errors.js'
import type { WriteAbortMessage, WriteAckMessage, WriteEndMessage, WriteFailedMessage, WriteMessage } from '../../../contracts/ipc.js'
import { CREDIT_COALESCE_BYTES, WRITE_HEARTBEAT_MS } from '../../../contracts/ipc.js'
import { errnoOf } from '../../errors.js'
import { WRITABLE_ALREADY_ENDED_CODE } from '../../adapters/socket-streams.js'

// The WRITE half of the credit-window relay (contracts/ipc.ts,
// handle-contracts.md's "Backpressure: a credit window"), run BACKWARDS
// from ./port-pump.ts's read side: the BROKER grants the byte window here.
// Pure and Electron-free like ./port-pump.ts -- `writable` is already a
// real WHATWG WritableStream, `send` is injected. See
// src/broker/README.md's "Design notes" for why there is no sequence
// number, why the heartbeat exists, and the stalled-peer measurement the
// trap below is written around.

export interface PortSinkOptions {
  readonly handleId: string
  readonly writable: WritableStream<Uint8Array>
  readonly send: (message: WriteAckMessage | WriteFailedMessage) => void
  /** LIMITS.writeWindowBytes in production; a caller-supplied number in tests. */
  readonly windowBytes: number
  /** Maps a raw write-rejection error to a closed-enum code. Defaults to 'internal'. */
  readonly mapError?: (error: unknown) => OrivonErrorCode
  /** WRITE_HEARTBEAT_MS in production; overridable in tests. */
  readonly heartbeatMs?: number
  /**
   * Called once if a write is refused (a window violation, a write after
   * write-end) or the underlying writable rejects a write for real (a dead
   * transport). Mirrors ./port-pump.ts's onStreamFailed: the caller uses it
   * to fail the handle for real, the same way a dead read direction does, so
   * the socket does not sit half-alive against its budget forever. An
   * app-initiated abort is NOT one of these cases -- see `onAbort` below.
   */
  readonly onSinkFailed?: (code: OrivonErrorCode, error: unknown) => void
  /**
   * Called once when the app calls writable.abort() on this handle, right
   * before `writer.abort()` itself runs. The caller's job is to reset the
   * REAL resource (handle-contracts.md's close table: `writable.abort(e)` ->
   * RST sent) -- the opposite of what onSinkFailed's CloseReason ('failed')
   * means, which is that the wire is already dead and must not be touched.
   */
  readonly onAbort?: () => void
  /** Called once, when the writing side is over: write-end has drained and the writer's close (our FIN) has been issued, or the writable had already ended under a write. */
  readonly onEnded?: () => void
}

export interface PortSink {
  /** Ignored if addressed to a different handle, or if the sink is stopped/ended. */
  readonly handleWrite: (message: WriteMessage) => void
  /** `writable.close()` -- half-close, FIN only. Ignored if addressed to a different handle. */
  readonly handleEnd: (message: WriteEndMessage) => void
  /** `writable.abort()` -- RST. Ignored if addressed to a different handle. */
  readonly handleAbort: (message: WriteAbortMessage) => void
  /**
   * Broker-initiated teardown (revocation, session close, or any other
   * reason `socket.closed` settled). Stops accepting further inbound
   * writes. Does NOT touch the writer -- the real wire teardown already
   * happened via the injected destroy callback before a caller reaches
   * this; see the implementation's own comment. Idempotent.
   *
   * `code`, given only for an ABNORMAL teardown, reports the real reason
   * to the renderer for any write still outstanding, rather than leaving
   * it to time out.
   */
  readonly stop: (code?: OrivonErrorCode) => void
}

/**
 * A hard ceiling on outstanding (accepted, not yet settled) writes,
 * independent of `windowBytes`. A zero- or near-zero-length chunk barely
 * touches the byte-based window at all -- `unacked` never grows for a
 * zero-length one -- so without this a flood of them could queue an
 * unbounded number of live promises, Node stream queue entries and
 * heartbeat-timer resets, reaching the T11b DoS the window exists to shut
 * through the one dimension it does not bound (message count, not bytes).
 */
const MAX_PENDING_WRITES = 128

function toWriteFailed (handleId: string, code: OrivonErrorCode, error?: unknown): WriteFailedMessage {
  const platformCode = error === undefined ? undefined : errnoOf(error)
  return platformCode === undefined || code === 'denied'
    ? { kind: 'write-failed', handleId, code }
    : { kind: 'write-failed', handleId, code, platformCode }
}

/**
 * True for the write() rejection `../../adapters/socket-streams.ts` produces
 * when OUR OWN writable is over already: our end was sent under this write. A
 * dedicated code from that adapter's own up-front `socket.writable` check,
 * not an inference from an error's `name`/`code` -- see that file's header.
 * Distinct from a genuine transport failure (ECONNRESET, EPIPE, ...), which
 * `mapSocketError` maps instead.
 */
function isWritableAlreadyEnded (error: unknown): boolean {
  return typeof error === 'object' && error !== null &&
    (error as { code?: unknown }).code === WRITABLE_ALREADY_ENDED_CODE
}

export function createPortSink (options: PortSinkOptions): PortSink {
  const { handleId, writable, send, windowBytes, mapError = () => 'internal', heartbeatMs = WRITE_HEARTBEAT_MS, onSinkFailed, onAbort, onEnded } = options
  const writer = writable.getWriter()

  let unacked = 0
  let sinceLastAck = 0
  let pendingCount = 0
  let stopped = false
  let ending = false
  let ended = false
  let heartbeatTimer: ReturnType<typeof setTimeout> | undefined

  function clearHeartbeat (): void {
    if (heartbeatTimer !== undefined) { clearTimeout(heartbeatTimer); heartbeatTimer = undefined }
  }

  function armHeartbeat (): void {
    clearHeartbeat()
    if (pendingCount === 0) return
    heartbeatTimer = setTimeout(() => {
      if (stopped || pendingCount === 0) return
      // Flush whatever was earned since the last ack first: a heartbeat that
      // always claimed zero would tell the renderer nothing was accepted
      // even when something genuinely was, just not yet enough to cross
      // CREDIT_COALESCE_BYTES on its own.
      if (sinceLastAck > 0) flush()
      else send({ kind: 'write-ack', handleId, bytesAccepted: 0 })
      armHeartbeat()
    }, heartbeatMs)
    // Self-re-arming and otherwise unbounded: an orphaned socket nobody
    // ever stops would keep this timer -- and with it the whole process --
    // alive on its own without this.
    heartbeatTimer.unref()
  }

  // `force` matters for a zero-length write: it adds nothing to
  // `sinceLastAck`, so once it is the last thing outstanding the ordinary
  // sinceLastAck > 0 guard would never flush it, and its write() promise
  // would resolve with no ack ever following.
  function flush (force = false): void {
    if (sinceLastAck > 0 || force) {
      send({ kind: 'write-ack', handleId, bytesAccepted: sinceLastAck })
      sinceLastAck = 0
    }
  }

  // `notifyHandle: false` skips onSinkFailed for two cases where it would be
  // the wrong caller to notify: our side already ended (this direction's own
  // failure, not the whole handle's) and handleAbort below, which reaches
  // the whole handle through `onAbort` instead -- onSinkFailed's CloseReason
  // ('failed') means the wire is already dead, exactly wrong for an abort.
  function fail (code: OrivonErrorCode, error?: unknown, notifyHandle = true): void {
    if (stopped) return
    stopped = true
    clearHeartbeat()
    send(toWriteFailed(handleId, code, error))
    if (!notifyHandle) return
    // A synthesized reason when the caller has no raw error of its own (a
    // window violation is this sink's OWN policy decision, not something the
    // underlying writable threw) -- so onSinkFailed's second argument is
    // never undefined, matching ./port-pump.ts's onStreamFailed, which
    // always carries a real error alongside its mapped code.
    onSinkFailed?.(code, error ?? new Error(`write sink failed: ${code}`))
  }

  // A connection that breaks with no write under way: once the peer has ended, no read is left to tell of it, and the app would go on
  // being told that what it writes is sent.
  writer.closed.catch((error: unknown) => { if (!ended) fail(mapError(error), error) })

  function closeWriterOnceDrained (): void {
    // The `ending` guard is load-bearing: pendingCount reaching zero is the
    // ORDINARY state between writes, not a signal that write-end was ever
    // requested. Without it, this fires -- and closes the writer -- after
    // every single write that happens to leave nothing else queued.
    if (!ending || pendingCount > 0 || ended) return
    ended = true
    clearHeartbeat()
    // NEVER AWAIT THIS. ../../adapters/socket-streams.ts's close() settles
    // once THIS side's own FIN is flushed -- it no longer waits on the
    // readable side too, the way Duplex.toWeb's close() did -- but flushing
    // still waits on the peer's receive window draining, with no deadline of
    // its own (A84): a peer that stops reading leaves it pending
    // indefinitely. Awaiting it here would block this whole handler on that
    // stall; ../../adapters/node-adapters.ts's destroySocket is the one
    // place a deadline eventually forces it (a SEPARATE `socket.end()` call,
    // reached through the handle table's own teardown, not through here). A
    // rejection here still needs reporting -- the FIN may never have gone
    // out, and the app should not believe its half-close succeeded.
    writer.close().catch((error: unknown) => { send(toWriteFailed(handleId, mapError(error), error)) })
    onEnded?.()
  }

  return {
    handleWrite (message) {
      if (stopped || message.handleId !== handleId) return
      // Deliberately rejects only THIS write, not the whole sink: a
      // well-behaved renderer's own WritableStreamDefaultWriter already
      // refuses to call write() after close(), so this only fires for a
      // hostile message sent directly on the port. Failing the write
      // direction is enough -- the socket stays registered and the READ
      // side stays alive, which is correct half-close (the write side
      // already has its real FIN queued via closeWriterOnceDrained), not
      // an oversight.
      if (ending || ended) { send(toWriteFailed(handleId, 'closed')); return }

      const length = message.chunk.byteLength
      if (unacked + length > windowBytes || pendingCount >= MAX_PENDING_WRITES) {
        fail('limit')
        return
      }

      unacked += length
      pendingCount++
      armHeartbeat()

      writer.write(message.chunk).then(
        () => {
          if (stopped) return
          unacked -= length
          sinceLastAck += length
          pendingCount--
          if (sinceLastAck >= CREDIT_COALESCE_BYTES || pendingCount === 0) flush(pendingCount === 0)
          armHeartbeat()
          if (pendingCount === 0) closeWriterOnceDrained()
        },
        (error: unknown) => {
          if (stopped) return
          pendingCount--
          // The writable was over, not the transport -- fail
          // only this direction, with the code for "you wrote after your
          // own writable already ended", never the whole handle.
          // The writing side is over, so the handle may be released once the reading side ends too.
          if (isWritableAlreadyEnded(error)) { fail('closed', undefined, false); onEnded?.(); return }
          fail(mapError(error), error)
        }
      ).catch(() => {
        // The .then() handlers above never throw; this exists only so a
        // future edit that makes one of them async cannot turn its own
        // rejection into an unhandled one, matching ../ipc.ts's own rule for
        // exactly this shape of fire-and-forget chain.
      })
    },

    handleEnd (message) {
      if (stopped || ending || ended || message.handleId !== handleId) return
      ending = true
      closeWriterOnceDrained()
    },

    handleAbort (message) {
      if (stopped || message.handleId !== handleId) return
      const reason = new Error('write-abort')
      // notifyHandle: false -- onAbort is the one that resets the real
      // resource; running onSinkFailed too would additionally tear it down
      // via the 'failed' CloseReason, a plain destroy that can race the real
      // reset and, on some platforms, win, silently turning the RST back
      // into the clean FIN this exists to avoid.
      fail('reset', reason, false)
      // onAbort ends the real socket, both directions of it. Aborting the
      // writer beside it would destroy the socket the stream was made of: for
      // a secure connection that is the TLS layer, whose ordinary close would
      // leave before the reset under it.
      if (onAbort !== undefined) { onAbort(); return }
      // A caller with no real socket underneath: only the local pair to settle.
      writer.abort(reason).catch(() => {})
    },

    stop (code) {
      if (stopped) return
      // `code` is only ever given for an ABNORMAL teardown (transport/relay/socket.ts
      // passes one when socket.closed rejects; an ordinary close/
      // sessionEnded passes none, matching ./port-pump.ts's own stop(code)
      // convention). A write still outstanding when that happens WOULD
      // eventually settle on its own once the real teardown below reaches
      // the underlying stream -- but `stopped` becomes true first, so that
      // settlement is silently swallowed, and the renderer would otherwise
      // learn nothing until its own WRITE_SILENCE_TIMEOUT_MS, reporting a
      // generic 'timeout' rather than the real reason.
      if (code !== undefined && pendingCount > 0) send(toWriteFailed(handleId, code))
      stopped = true
      clearHeartbeat()
      // Deliberately does NOT touch `writer`. By the time a caller reaches
      // this (transport/relay/socket.ts, from socket.closed settling), the REAL wire
      // teardown has already happened -- HandleTable's injected destroy
      // callback (node-adapters.ts's destroySocket) already sent the
      // CloseReason-correct signal (FIN for 'closed'/'sessionEnded', RST
      // for 'revoked') directly on the raw socket, and handle-contracts.ts
      // documents that release() waits for it before `closed` ever settles.
      // Calling writer.abort() here would send a SECOND, possibly
      // contradictory signal -- an RST after a real FIN already went out
      // for an ordinary 'closed'. Any write still in flight settles on its
      // own once the underlying stream reflects that same real teardown.
    }
  }
}
