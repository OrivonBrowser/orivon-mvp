// `orivon.net.connectSecure`'s own broker vocabulary: the dial it injects and
// the socket it hands back. Split out of ./broker-contracts.ts by subsystem,
// as ./fs-contracts.ts was, and re-exported from there. No runtime code.

import type { SecureConnectOptions, SecureHandshake } from '../contracts/index.js'
import type { FailableTcpSocket } from './handles/handle-contracts.js'
import type { DialedSocket } from './broker-contracts.js'

/** The TLS options of one `connectSecure` call, already shape-checked at the IPC boundary (./transport/secure-connect-params.ts). */
export type SecureDialOptions = Omit<SecureConnectOptions, 'host' | 'port' | 'localPort'>

/**
 * Where one secure dial goes.
 *
 * `host` is exactly `ConnectSecureAllowed.host` (policy/connect-secure.ts):
 * normalised and already checked against the grant. The certificate is
 * verified against it, and SNI carries it, unless the options name a
 * `servername`.
 *
 * `addresses`, WHEN PRESENT, ARE WHAT GETS DIALLED, and `host` is then never
 * resolved again; the certificate is still verified against `host`. The broker
 * supplies them for a direct dial. When the handshake the app asked for would
 * not bind `host` to the peer by itself (../capabilities/net-connect-secure.ts's
 * `bindsGrantedName`), each is a literal `checkConnect` (policy/connect.ts)
 * already approved, so connecting to the name a second time would be the second
 * resolution T12 forbids. When it does bind, they are the injected resolver's
 * answers, unchecked: the name and the certificate are the authorisation.
 * Absent, `host` is an address literal and is dialled as it is.
 */
export interface SecureDialTarget {
  readonly host: string
  readonly port: number
  readonly addresses?: readonly string[]
  /** The port the connection leaves from, when the app chose one. */
  readonly localPort?: number
  /**
   * The certificate must chain to a root the runtime trusts by itself: one a
   * `pfx` bundle brought does not count (../capabilities/net-connect-secure.ts).
   */
  readonly runtimeRootsOnly?: boolean
  /**
   * The peer is on the internet, so the roots this computer's own store adds to the runtime's may vouch for it too (./adapters/computer-roots.ts).
   * Never set for an address of this computer or its network: there the name and such a certificate would open what the grant does not name.
   */
  readonly computerRoots?: boolean
}

/** A dialled secure connection: the plaintext `DialedSocket` plus what its handshake established. */
export interface DialedSecureSocket extends DialedSocket, SecureHandshake {}

/**
 * Opens a TLS-secured connection. The handshake, chain validation and
 * hostname verification all happen inside this call, on the trusted side
 * (ADR-0017, ./adapters/tls-adapter.ts), under whatever `options` the app
 * set -- `rejectUnauthorized: false` really skips the refusal, as in Node.
 *
 * `signal` fires the instant the grant authorising this connection is
 * revoked while the handshake is still in flight, exactly as `Dial`'s does.
 */
export type DialSecure = (target: SecureDialTarget, options: SecureDialOptions, signal: AbortSignal) => Promise<DialedSecureSocket>

/** `connectSecure`'s handle: `connect`'s `FailableTcpSocket` plus the handshake facts the page's `SecureTcpSocket` carries. */
export type FailableSecureTcpSocket = FailableTcpSocket & SecureHandshake
