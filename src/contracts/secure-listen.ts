// What orivon.net.listenSecure returns and what each connection it accepts
// reports. The rules at the top of ./handles.ts apply to every type here (rule
// 3 above all: nothing is a cache a later event fills); the types sit in their
// own file so that one stays within its size limit.

import type { PeerCertificate, TcpServer, TcpSocket } from './handles.js'

/**
 * What an accepted secure connection's handshake established, captured when
 * it completed and never updated afterwards: the listening side's
 * `SecureHandshake` (./handles.js).
 */
export interface AcceptedHandshake {
  /**
   * True only when the listener asked for a client certificate
   * (`SecureListenOptions.requestCert`) and the client's chained to a trusted
   * root: the listener's `ca`, or the runtime's built-in roots without one;
   * false otherwise, every connection to a listener that asked for none
   * included.
   */
  readonly authorized: boolean
  /**
   * Why verification of the client's certificate failed: the runtime's own
   * code for it (the string Node puts in `tlsSocket.authorizationError`), or
   * one of the broker's when the runtime reported as verified a connection
   * that presented no certificate in its own handshake:
   * `ERR_TLS_NO_PEER_CERTIFICATE`, or `ERR_TLS_SESSION_REUSED` for a resumed
   * session, which a listener never offers. Present only when `requestCert`
   * with `rejectUnauthorized: false` let such a connection through.
   */
  readonly authorizationError?: string
  /** The protocol ALPN settled on, or false when none was offered or none agreed. */
  readonly alpnProtocol: string | false
  /** The CLIENT's certificate, or null when none was asked for or none presented. */
  readonly peerCertificate: PeerCertificate | null
  /** The name the client sent through SNI, or false when it sent none: Node's `tlsSocket.servername`. */
  readonly servername: string | false
}

/**
 * A connection a `listenSecure` listener accepted: plaintext on
 * `readable`/`writable`, exactly as an accepted `TcpSocket`'s, plus what its
 * handshake established.
 */
export interface AcceptedSecureSocket extends TcpSocket, AcceptedHandshake {}

/**
 * What `orivon.net.listenSecure` returns: a `TcpServer` whose connections
 * arrive only once their TLS handshake has completed (ADR-0120).
 * `connections` has `highWaterMark: 0` and each read delivers one
 * established connection, as `TcpServer`'s does. The broker runs the
 * handshakes of waiting connections ahead of the app's reads, a bounded
 * number at a time per listener, each within `LIMITS.secureHandshakeMs`; a
 * connection whose handshake fails or runs out of time is reset, never
 * reaches the app, and is counted in `orivon://report`. Accepted sockets are
 * derived handles, as `TcpServer`'s: closing the server closes them.
 */
export interface SecureTcpServer extends TcpServer {
  readonly connections: ReadableStream<AcceptedSecureSocket>
}
