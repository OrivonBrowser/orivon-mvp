// What an app passes to orivon.net.connect, orivon.net.connectSecure and
// orivon.net.listenSecure. The methods live in ./capability-api.ts, which
// re-exports these three types so that file stays within its size limit and no
// import site changes.

import type { BindScope } from './capability-api.js'

/**
 * Which IP versions a listener or a UDP socket is opened on (`listen`,
 * `listenSecure` and `udpBind`). The scope still decides who reaches it:
 * `'local'` is loopback (`127.0.0.1`, `::1`), `'network'` every interface.
 *
 * - `'ipv4'`, the default: IPv4 only.
 * - `'ipv6'`: IPv6 only. No IPv4 peer arrives, in mapped form or otherwise.
 *   Where the system opens no IPv6 socket it rejects with `'unreachable'` and
 *   a real `platformCode`; one that opens it with IPv6 turned off gives a
 *   socket nobody reaches.
 * - `'both'`: one handle on the same port for both versions, the port free in
 *   both when `port` is 0. A named port taken in either rejects (`'limit'`,
 *   `platformCode` `EADDRINUSE`) and leaves nothing bound. Where the system
 *   opens no IPv6 socket it is IPv4 alone. `localAddress` says which the handle
 *   got: `::1` or `::` for both, `127.0.0.1` or `0.0.0.0` for IPv4 alone. It
 *   counts as one socket against the app's limit, and closing it closes both.
 *
 * A port another program holds on `127.0.0.1` counts as taken for `'ipv6'` and
 * `'both'`, since a program that asks for `localhost` tries `::1` first. A port
 * another site listens on counts as taken in every version.
 *
 * An IPv4 peer is always reported in its ordinary IPv4 form, never as
 * `::ffff:a.b.c.d`. A link-local IPv6 address is reported without the
 * interface name the system appends, and cannot be sent to.
 *
 * A browser without this option ignores it and opens IPv4: `localAddress`
 * shows what was opened. Its `listenSecure` rejects `'invalid'` instead, as for
 * any option it does not know.
 */
export type IpFamily = 'ipv4' | 'ipv6' | 'both'

/**
 * The one address a listener or a UDP socket is opened on (`address` of
 * `listen`, `listenSecure` and `udpBind`), in place of the scope's own. An
 * address literal, never a name, without brackets or a zone:
 *
 * - `scope: 'local'`, the default: any address in `127.0.0.0/8`, or `::1`.
 *   macOS has only `127.0.0.1` of the first unless the person added more.
 * - `scope: 'network'`: one of the addresses `net.localAddresses()` answers.
 *
 * The grant and its ports are the scope's, as without it. Any other address
 * rejects `'unreachable'` with `platformCode` `EADDRNOTAVAIL`. The address
 * decides the IP version: a `family` that does not fit it, `'both'` included,
 * and anything that is not an address literal reject `'invalid'`.
 *
 * The socket stays on that address: while the computer no longer has it (the
 * network changed), nothing reaches the socket, and nothing moves it to the
 * new one. A page's own media and a `web.embed` local pattern load only from
 * a listener on `127.0.0.1` or on a whole scope.
 *
 * A browser without this option ignores it and opens the scope's own:
 * `localAddress` shows what was opened.
 */
export type ListenAddress = string

/**
 * The port an outgoing connection leaves from (`localPort` of `connect` and
 * `connectSecure`), an integer from 1024 to 65535, for programs that connect
 * to each other through routers. Anything else rejects `'invalid'`. It adds
 * no grant and widens none.
 *
 * A program that listens on the port cannot also connect from it: the
 * connection rejects, and so does every new try while the listener is open. TCP
 * hole punching that needs a listener and outgoing connections on one port at
 * once therefore does not work; two sides that only connect to each other from
 * chosen ports need no listener. What else one port serves is the system's
 * rule. On Linux, further connections from it to other destinations while
 * nothing listens on it, and a listener opened after a connection left from
 * it. On Windows neither: one socket per port. macOS is not measured.
 *
 * A port that cannot be used rejects `'limit'` with `platformCode`
 * `EADDRINUSE`: a listener holds it, the app's own included, another site
 * holds it, or a connection from it to the same destination is open or closed
 * moments ago (`TcpSocket.reset` leaves none behind, `close` may for about a
 * minute).
 *
 * A connection through the person's proxy or tunnel has no port of the app's
 * choosing: asking for one rejects `'denied'`. This computer itself is
 * reached directly, so the port applies there.
 *
 * A browser without this option ignores it: the socket's `localPort` shows
 * the port that was used.
 */
export type OutgoingPort = number

/**
 * `orivon.net.connect`'s argument.
 */
export interface ConnectOptions {
  readonly host: string
  readonly port: number
  /**
   * Abandons the attempt, as destroying a connecting socket does under Node.
   * Aborting it before the call settles stops the dial, frees what it held
   * (the per-origin in-flight slot, a half-open connection the OS had
   * already made) and rejects the call with `'closed'`: the app withdrew
   * the operation, which is what that code says of a handle too. Aborting
   * a signal that is already aborted rejects at once, with no attempt made.
   * Aborting after the call settled does nothing: the app closes the socket
   * it holds, as it would any other. A `signal` that is not an
   * `AbortSignal` rejects with `'invalid'`.
   */
  readonly signal?: AbortSignal
  /** The port to leave from: `OutgoingPort`. */
  readonly localPort?: OutgoingPort
}

/**
 * `orivon.net.connectSecure`'s argument. Every field past `port` is
 * optional and carries Node's own `tls.connect` meaning under Node's own
 * name, except `alpnProtocols` (Node's `ALPNProtocols`). PEM values are
 * strings and binary ones `Uint8Array`, and each is bounded in size: an
 * oversized or malformed option rejects the call with `'invalid'` naming it.
 * Key material serves this one connection only: it is never written to disk
 * and never logged.
 */
export interface SecureConnectOptions {
  readonly host: string
  readonly port: number
  /** Abandons the attempt: `ConnectOptions.signal`'s meaning, the same for both calls. */
  readonly signal?: AbortSignal
  /** The port to leave from: `OutgoingPort`. */
  readonly localPort?: OutgoingPort
  /**
   * Default true. `false` completes the handshake whatever the certificate
   * says, and the connection is then ENCRYPTED BUT UNAUTHENTICATED: anyone
   * on the network path can impersonate the server, read everything and
   * change it. That is the app's own choice, made in its own code (Electrum
   * servers, LND nodes and LAN services commonly present self-signed
   * certificates), and nothing the person granting the app was shown.
   * `SecureTcpSocket.authorized`/`authorizationError` still report what
   * verification found.
   */
  readonly rejectUnauthorized?: boolean
  /**
   * Trust anchors in PEM, one per string or several concatenated. They
   * REPLACE the runtime's built-in roots for this one connection, exactly as
   * Node's `ca` does; an app that wants both passes both.
   */
  readonly ca?: string | readonly string[]
  /** A client certificate chain in PEM, presented when the server asks for one. Paired with `key`; `pfx` is the alternative. */
  readonly cert?: string
  /** The private key for `cert`, in PEM. */
  readonly key?: string
  /** A PKCS#12 bundle holding a client certificate and its key. */
  readonly pfx?: Uint8Array
  /** Decrypts `key` or `pfx`. */
  readonly passphrase?: string
  /**
   * The name sent as SNI and verified against the certificate, when it
   * differs from `host`. Absent, it is `host` when that is a name; `''`
   * sends no SNI and verifies against `host`. Never an address literal.
   * What the connection reaches is decided by `host` alone.
   */
  readonly servername?: string
  /** Protocols offered through ALPN, most preferred first (`['h2', 'http/1.1']`). The one agreed is `SecureTcpSocket.alpnProtocol`. */
  readonly alpnProtocols?: readonly string[]
}

/**
 * `orivon.net.listenSecure`'s argument: `listen`'s `port` and `scope`, and
 * the TLS options of Node's `tls.createServer` that the broker honours, under
 * Node's own names except `alpnProtocols` (Node's `ALPNProtocols`). The app
 * supplies its own certificate and key (`cert` and `key`, or `pfx`), as every
 * Node server does; without one the call rejects with `'invalid'`. PEM values
 * are strings and binary ones `Uint8Array`, each bounded in size as
 * `SecureConnectOptions`' are: an oversized, malformed or unknown option
 * rejects with `'invalid'` naming the option, never its value. Key material
 * crosses to the broker once, is held only in the listener's TLS context for
 * the listener's life, and is never written to disk, logged or reported
 * (ADR-0120).
 */
export interface SecureListenOptions {
  readonly port: number
  /** `listen`'s `scope`, with its default (`'local'`) and its grant. */
  readonly scope?: BindScope
  /** `listen`'s `family`, with its default (`'ipv4'`). */
  readonly family?: IpFamily
  /** `listen`'s `address`: `ListenAddress`. */
  readonly address?: ListenAddress
  /** The server's certificate chain in PEM. Paired with `key`; `pfx` is the alternative. */
  readonly cert?: string
  /** The private key for `cert`, in PEM. */
  readonly key?: string
  /** A PKCS#12 bundle holding the server's certificate chain and its key. */
  readonly pfx?: Uint8Array
  /** Decrypts `key` or `pfx`. */
  readonly passphrase?: string
  /**
   * Trust anchors in PEM, one per string or several concatenated, for the
   * certificates CLIENTS present. They REPLACE the runtime's built-in roots
   * for this listener, exactly as Node's `ca` does.
   */
  readonly ca?: string | readonly string[]
  /** Default false. `true` asks each client for a certificate; `AcceptedHandshake` reports what it presented. */
  readonly requestCert?: boolean
  /**
   * Default true, and meaningful only with `requestCert`: a client whose
   * certificate fails verification is refused at the handshake and never
   * reaches the app. `false` lets it through with
   * `AcceptedHandshake.authorized` false and `authorizationError` set.
   */
  readonly rejectUnauthorized?: boolean
  /** Protocols the server accepts through ALPN, most preferred first. The one agreed is `AcceptedHandshake.alpnProtocol`. */
  readonly alpnProtocols?: readonly string[]
}
