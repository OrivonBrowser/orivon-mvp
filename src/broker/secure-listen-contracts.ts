// `orivon.net.listenSecure`'s own broker vocabulary: the listener it injects
// and the socket it hands back. Split out of ./broker-contracts.ts by
// subsystem, as ./secure-dial-contracts.ts was, and re-exported from there.
// No runtime code.

import type { AcceptedHandshake, BindScope, IpFamily, SecureListenOptions } from '../contracts/index.js'
import type { DestroyResource, FailableTcpServer, FailableTcpSocket } from './handles/handle-contracts.js'
import type { PortRange, TakenPort } from './policy/bind.js'
import type { DialedSocket } from './broker-contracts.js'
import type { WaitingConnections } from './listen-contracts.js'

/**
 * The TLS options of one `listenSecure` call, already shape-checked at the IPC boundary
 * (./transport/secure-listen-params.ts). Key material: it is read once, to build the listener's TLS context, and is
 * never logged, reported or kept (security-model.md T11d).
 */
export type SecureListenTls = Omit<SecureListenOptions, 'port' | 'scope' | 'family'>

/** An accepted connection whose handshake has completed: the plaintext `DialedSocket` plus what the handshake established. */
export interface AcceptedSecureDialed extends DialedSocket, AcceptedHandshake {}

/**
 * What a TLS listener knows about itself for `orivon://report`, read live. Never key material, a passphrase or PEM:
 * the subject and expiry are of the certificate the app serves, which every client of the port receives anyway.
 */
export interface TlsServerFacts {
  /** The served certificate's subject on one line. Absent for a `pfx` until the first handshake has completed. */
  readonly subject?: string
  /** The served certificate's expiry, as Node prints it (`valid_to`). Absent as `subject` is. */
  readonly validTo?: string
  /** Connections whose handshake failed or ran out of time: reset, never delivered. */
  readonly handshakesFailed: number
  /** The runtime's own code for the latest such failure (`ERR_SSL_...`, `ERR_TLS_HANDSHAKE_TIMEOUT`), never its message. */
  readonly lastErrorCode?: string
}

/** A TLS listener of one origin, as `Broker.app.tlsListenersSync` returns it. */
export interface TlsListenerReport extends TlsServerFacts {
  readonly port: number
  readonly scope: BindScope
}

/** `ListenedServer`'s secure counterpart: `accept()` resolves only connections whose TLS handshake has completed. */
export interface ListenedSecureServer {
  readonly localAddress: string
  readonly localPort: number
  accept(): Promise<AcceptedSecureDialed | null>
  readonly destroy: DestroyResource
  /** As `ListenedServer`'s. A connection that waits for its handshake, or runs one, counts. */
  readonly waiting?: WaitingConnections
  facts(): TlsServerFacts
}

/**
 * Opens a TCP listener exactly as `Listen` does and serves TLS on it, with `tls`'s credentials. Bad credentials reject
 * `'invalid'` before any port is bound, with a message that names the option and never carries the key material.
 * `taken` names the ports it treats as taken, as `Listen`'s does, and is asked once the credentials have loaded. (../adapters/tls-listen-adapter.ts.)
 */
export type ListenSecure = (
  ranges: readonly PortRange[], signal: AbortSignal, scope: BindScope, tls: SecureListenTls, taken?: TakenPort, family?: IpFamily, ownsIpv4?: (port: number) => BindScope | undefined, address?: string
) => Promise<ListenedSecureServer>

/** `listenSecure`'s handle: `listen`'s `FailableTcpServer` whose connections carry the handshake facts their page-side `AcceptedSecureSocket` has. */
export type FailableSecureTcpServer = Omit<FailableTcpServer, 'connections'> & {
  readonly connections: ReadableStream<FailableTcpSocket & AcceptedHandshake>
}
