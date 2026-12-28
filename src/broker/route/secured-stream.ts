// TLS over a connection a route has opened already, handed over once its handshake is done. Node's client asks of every
// stream a request is given whether bytes wait on it, and ends the request with "socket hang up" before it is sent if they
// do. The first bytes of a handshake count: a stream handed over before it is secure loses the request to a server that
// answers within the tick.

import type { Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import type { ConnectionOptions, TLSSocket } from 'node:tls'

export interface HandshakeLimits {
  /** Ends the handshake. It is let go of once the stream is handed over. */
  readonly signal?: AbortSignal | undefined
  /** The stream's own timeout, from the start of the handshake on and still set when the stream is handed over; during the handshake it fails with `error`. */
  readonly idle?: { readonly ms: number, readonly error: () => Error } | undefined
}

/** What Node's client says of a request its signal ended. */
export function abandoned (signal: AbortSignal): Error {
  return Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' })
}

/**
 * The secure stream over `carrier`, which it owns from here on: a handshake that fails, or is ended by `limits`, leaves
 * neither open. Rejects with the handshake's own error, as a request given the stream at once would have.
 */
export async function secureOver (carrier: Socket, options: ConnectionOptions, limits: HandshakeLimits = {}): Promise<TLSSocket> {
  const { signal, idle } = limits
  try {
    if (signal?.aborted === true) throw abandoned(signal)
    const secure = tlsConnect({ ...options, socket: carrier })
    // Stays on: an error between here and the listener of whoever takes the stream would end the process.
    secure.on('error', () => {})
    await new Promise<void>((resolve, reject) => {
      const onAbort = (): void => { secure.destroy(abandoned(signal!)) }
      const onIdle = (): void => { secure.destroy(idle!.error()) }
      const over = (): void => {
        signal?.removeEventListener('abort', onAbort)
        secure.off('timeout', onIdle).off('error', onError).off('close', onClose)
      }
      const onError = (error: Error): void => { over(); reject(error) }
      const onClose = (): void => { onError(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })) }
      signal?.addEventListener('abort', onAbort, { once: true })
      if (idle !== undefined) secure.setTimeout(idle.ms, onIdle)
      // Nothing may be awaited between this event and the request: what the server sends next would count as waiting.
      secure.once('secureConnect', () => { over(); resolve() }).once('error', onError).once('close', onClose)
    })
    return secure
  } catch (error) {
    carrier.destroy()
    throw error
  }
}
