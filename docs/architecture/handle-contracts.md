# Handle contracts specification

> This document defines the handle types named but not specified in
> `capability-api.md` section v0 surface: `TcpSocket`, `TcpServer`, `UdpSocket`, `FileHandle`,
> `IdentityHandle` and, provisionally, `BareWorker`. It is a sibling of that document, not a section inside it, and the same
> care level applies (ADR-0002: the Electron shell is tied to one engine, this interface is not),
> kept separate so the policy content in `capability-api.md` stays readable at its current
> length.
>
> **WHATWG streams are the durable interface. Node shapes are presented by `orivon-node-shim`
> on top, not by this layer** (`ADR-0008`). `orivonApiVersion: 0` still applies: breaking
> changes are permitted here while it is 0.
>
> **Per-handle build status is not tracked here.**
> [`../planning/compatibility-matrix.md`](../planning/compatibility-matrix.md) carries it,
> re-derived from the tree. This document says what each handle *does*.

## Common shape

Every handle returned by `orivon.*` shares this base:

```ts
interface Handle {
  readonly id: string                // opaque; per-origin, not forgeable across origins (T11c)
  readonly closed: Promise<void>     // resolves on clean close, rejects with OrivonError otherwise
  close(): Promise<void>             // idempotent
}
```

- **Handles are never transferable** (`capability-api.md` design rule 3). `MessagePort` is
  transferable and carries no sender identity; a transferred handle would be a bearer
  capability the broker cannot see. This is already decided, restated here because every
  section below depends on it.
- **Every operation re-checks ownership** against the per-origin handle table before it runs
  (T11c). A handle ID from one origin is meaningless presented by another.
- **Every handle records the grant ID that authorised it**, captured at acquisition. This is
  what section Revocation walks.

## Errors: a closed enum

```ts
class OrivonError extends Error {
  readonly code: OrivonErrorCode   // closed enum below
  readonly platformCode?: string   // e.g. 'ECONNREFUSED' -- advisory, unversioned
  readonly handleId?: string
}
```

| code | meaning |
|---|---|
| `denied` | outside what was granted: pattern mismatch, undeclared capability, privileged port, blocked address range |
| `revoked` | the grant authorising this handle was withdrawn |
| `unreachable` | the peer could not be reached (refused, no route, DNS failure) |
| `timeout` | the operation exceeded its deadline |
| `reset` | the peer terminated an established connection abruptly |
| `closed` | operation attempted on a handle that is already closed |
| `limit` | a resource limit was hit (quota, socket count, in-flight cap) |
| `invalid` | malformed argument: bad path, bad address, bad option |
| `notFound` | the named file or directory does not exist |
| `exists` | the named file or directory already exists |
| `internal` | a broker fault: a part of the shell the call needs is missing, or a state it keeps could not be written; always logged. An app is not meant to meet it, except in one case that is *provisional*: `orivon.app.manifest()` from a page whose origin has no registered manifest (an ordinary tab) rejects `internal`. A dedicated answer for "no manifest registered for this page" would settle it, to be decided before `orivonApiVersion` reaches 1 |
| `unavailable` | permitted, but not reachable right now -- `orivon.secrets` when the seed it derives from has no OS keyring to persist in (`ADR-0033`). Unlike `denied`, the same call may succeed later |

**Rules:**

- **Closed.** An app may switch on `code` exhaustively and treat an unrecognised value as a
  bug, not a case to silently ignore. Adding a code is a breaking change once
  `orivonApiVersion` reaches 1; see section Versioning.
- `platformCode` carries the underlying engine's own detail, a Node errno today
  (`ECONNREFUSED`, `ENOENT`, ...), whatever another host exposes later. **Advisory and
  unversioned.** An app that branches on `platformCode` is coding against the engine
  underneath, not against Orivon, and that code may need adjustment if the engine
  underneath changes, as design rule 7 anticipates. It exists so
  `orivon-node-shim` can reconstruct a faithful Node `Error` (`err.code === 'ECONNREFUSED'`
  is a real Node idiom and must keep working through the shim).
- **`denied` never carries a `platformCode`, and is uniform across every reason for denial.**
  This is deliberate, not an oversight; see section How much failure detail an app receives below.
- Every other code, for an address or resource the app was **permitted** to attempt, carries
  the real `platformCode`. See the section immediately below for why.

### How much failure detail an app receives

Apps get the true, specific reason for a failure (refused, timed out, no route, name doesn't
resolve) whenever the attempt was one the app was permitted to make. Detail is not withheld
across the board to frustrate network scanning.

**Why.** Withholding detail everywhere breaks the large
body of existing Node code that branches on specific error codes (`ECONNREFUSED` vs.
`ETIMEDOUT` vs. `EHOSTUNREACH` drive real retry and fallback logic), which directly costs
`orivon-node-shim`'s mechanical-port goal (design rule 1) and `app-compatibility.md`'s
tier-2 porting cost. Address policy (T12) already denies private ranges unless the manifest
explicitly declares them and the user grants it, so the addresses an app can legally probe
are addresses any ordinary web page can already probe via `fetch` timing side channels, so
detailed TCP errors add little that is not already leakable. Where a user *has* explicitly
granted a private-range pattern, detailed errors inside that range are what consenting to
the grant means.

**That covers attempts the app was *allowed* to make.** A `denied` result, where the attempt itself was outside the grant, carries no
detail and is identical regardless of *why* it was denied (privileged port, pattern
mismatch, blocked private range, capability absent from the manifest). If `denied` varied by
reason, an app could iterate through denials and map exactly which pattern, port, or address
class is blocked, turning the permission boundary itself into a probe target. The two rules do
not conflict: detail is owed for attempts inside the grant, and the boundary itself stays
uninformative.

## TcpSocket

> **Implemented end to end**: `src/broker/capabilities/net.ts`'s `connect`, `src/broker/transport/ipc.ts`'s
> control-channel dispatch and real `MessageChannelMain` port, `src/broker/transport/relay/port-pump.ts`'s
> read-side credit pump and `port-sink.ts`'s write side. Reachable from a real page as
> `window.orivon.net.connect`, whose `readable`/`writable` are built in the main world by
> `src/preload/surface/main-world-sockets.ts`; e2e-verified. TCP only; `net.connectSecure` returns the same
> shape over broker-terminated TLS (`ADR-0017`), plus what its handshake established
> (`SecureTcpSocket`, below).

```ts
interface TcpSocket extends Handle {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
  readonly remoteAddress: string   // the RESOLVED ip -- matches what the policy check ran against
  readonly remotePort: number
  readonly localAddress: string
  readonly localPort: number
  setNoDelay(on: boolean): Promise<void>
  setKeepAlive(on: boolean, initialDelayMs?: number): Promise<void>
}
```

- `orivon.net.connect()` resolves **after** the TCP handshake completes. There is no
  `connect` event and no observable "connecting" state on the returned object: the
  resolution of the promise *is* the connect event (design rule 2: everything is async).
- **General rule, and the fix for the gate-1b `address()` problem below:** anything Node
  exposes as a *synchronous* property is resolved by the broker before the acquisition
  promise settles, and handed to the app as a plain, already-populated value. It is never a
  cache that starts empty and fills in from a later event.
- `remoteAddress` is the address the connection actually reached: the **resolved** address,
  not the hostname the app asked for. This is required by T12: manifest patterns are checked
  against resolved addresses, and an app inspecting what it actually connected to must see
  the same address the policy check saw, or DNS-rebinding-style confusion becomes possible
  again one layer up.

### A secure socket: what its handshake established

`orivon.net.connectSecure` returns a `SecureTcpSocket`: everything above, plus the handshake's
facts as plain data, captured once when the handshake completed (the general rule above).
`capability-api.md`'s `SecureConnectOptions` is what the app may ask the handshake for.

```ts
/**
 * The peer's certificate as a secure connection's handshake received it (the
 * server's, or the client's on a connection a listener accepted): plain data,
 * captured once when the handshake completed. The field names and formats are
 * Node's own `tlsSocket.getPeerCertificate()` ones, so a ported app's pinning
 * or identity-checking code reads them unchanged. Public data the peer sent;
 * no key material is ever here.
 */
interface PeerCertificate {
  /** Distinguished-name fields (`CN`, `O`, `OU`, ...). A field the certificate repeats is an array. */
  readonly subject: Readonly<Record<string, string | readonly string[]>>
  readonly issuer: Readonly<Record<string, string | readonly string[]>>
  /** Node's own rendering, e.g. `'DNS:example.com, IP Address:192.0.2.1'`. Absent when the certificate carries no subjectAltName. */
  readonly subjectaltname?: string
  /** The validity bounds as Node prints them, e.g. `'Sep 23 00:00:00 2026 GMT'`. */
  readonly valid_from: string
  readonly valid_to: string
  /** Uppercase hex, as Node reports it. */
  readonly serialNumber: string
  /** SHA-1 of the DER encoding, colon-separated uppercase hex. */
  readonly fingerprint: string
  /** SHA-256 of the DER encoding, colon-separated uppercase hex. */
  readonly fingerprint256: string
  /** The certificate itself, DER-encoded. */
  readonly raw: Uint8Array
  /** The public key as DER-encoded SubjectPublicKeyInfo: what public-key pinning hashes. Absent for a key type the runtime cannot export. */
  readonly pubkey?: Uint8Array
}

/**
 * What a secure connection's handshake established, captured when it
 * completed and never updated afterwards.
 */
interface SecureHandshake {
  /**
   * True when the certificate chained to a trusted root and named the host
   * it was verified against. A connection made with the default
   * `rejectUnauthorized` is never false here: failing verification refuses
   * it instead. False only when the app itself asked to proceed regardless
   * (`SecureConnectOptions.rejectUnauthorized`).
   */
  readonly authorized: boolean
  /**
   * Why verification failed, as the runtime's own code for it
   * (`'DEPTH_ZERO_SELF_SIGNED_CERT'`, `'CERT_HAS_EXPIRED'`,
   * `'ERR_TLS_CERT_ALTNAME_INVALID'`, ...) -- the string Node puts in
   * `tlsSocket.authorizationError`. Absent whenever `authorized` is true.
   */
  readonly authorizationError?: string
  /** The protocol ALPN settled on, or false when none was offered or none agreed. */
  readonly alpnProtocol: string | false
  /** The server's certificate, or null when it presented none. */
  readonly peerCertificate: PeerCertificate | null
}

/**
 * What `orivon.net.connectSecure` returns: a `TcpSocket` carrying the
 * connection's plaintext, exactly as `connect()`'s does, plus what its
 * handshake established.
 */
interface SecureTcpSocket extends TcpSocket, SecureHandshake {}
```

### Close and half-close

| action | wire effect | `readable` | `writable` | `closed` |
|---|---|---|---|---|
| `writable.close()` | FIN sent | open | closed | pending |
| peer sends FIN | n/a | ends (EOF, no error) | open | pending |
| both of the above | n/a | closed | closed | resolves |
| `socket.close()` | FIN sent, then handle released | closed | closed | resolves |
| `writable.abort(e)` | RST sent | errored | errored | rejects `reset` |
| `socket.reset()` | RST sent at once, what is queued dropped | errored | errored | rejects `reset` |
| peer resets | RST received | errored | errored | rejects `reset` |
| grant revoked | RST sent | errored | errored | rejects `revoked` |

Closing the writable side does **not** close the readable side; that pairing is Node's
`socket.end()`, and half-close is load-bearing: a BitTorrent peer connection sends a
choke/interested handshake and keeps reading long after it has stopped writing new requests.
`closed` only settles once both directions have reached a terminal state.

`writable.abort()` waits for the write under way, which never ends when the other side has stopped
reading. `reset()` does not wait. It does nothing on a closed socket, so it cannot shorten the drain
`close()` started. Through a route the reset ends at the proxy.

### Backpressure: a credit window

> **Where each half lives.**
>
> - Broker read side: `src/broker/transport/relay/port-pump.ts`'s `pumpLoop` stops reading the OS socket at
>   credit zero.
> - Renderer read side: `src/preload/ports/socket.ts`'s `reportConsumed` flushes a
>   `CreditMessage` once `CREDIT_COALESCE_BYTES` has been consumed, and otherwise coalesces.
> - Broker write side: `src/broker/transport/relay/port-sink.ts` coalesces `WriteAckMessage` against the same
>   constant (see section Write direction below).
>
> **One deliberate departure from the text below, made knowingly.** This section specifies
> coalescing as "at most one credit message per 64 KiB consumed, **or once per animation
> frame**". The implementation uses a `setTimeout` macrotask, not `requestAnimationFrame`: rAF
> does not fire in a backgrounded tab, and a torrent downloading in a background tab is the
> ordinary case for this browser rather than an edge one. Coalescing must not depend on the tab
> being visible. `open-questions.md` A48 records the whole resolution.

This is the flow control `capability-api.md` section Throughput requires, because `MessagePortMain` has
no documented backpressure of its own.

- The broker sends at most `WINDOW` bytes (default **1 MiB**) ahead of what the renderer has
  acknowledged consuming.
- The renderer's `readable` is a `ReadableStream` backed by
  `ByteLengthQueuingStrategy({ highWaterMark: WINDOW })`. Its internal `pull()` only fires
  once the app has genuinely drained the queue below the high-water mark, and firing it sends
  a credit message back to the broker carrying the number of bytes consumed since the last
  credit update.
- When the outstanding-credit budget reaches zero, the broker **stops reading the underlying
  OS socket**, and it does not keep reading and buffer in the main process. This propagates real
  TCP backpressure to the remote peer, which is the whole point: buffering in the broker just
  moves the memory-growth problem from the renderer to the main process instead of solving
  it.
- `writable`'s `write()` resolves only once the broker has accepted the bytes into the OS
  socket send buffer, so an app that `await`s each write receives genuine write-side
  backpressure too.
- Credit updates are **coalesced**: at most one credit message per 64 KiB consumed, or once
  per animation frame, whichever comes first. A 52 MB/s stream (gate 4's measured throughput)
  must not emit a broker message per chunk of data, because that reintroduces the per-message IPC
  cost `capability-api.md` section Throughput moved off the main channel in the first place.

### Backpressure: write direction

The write direction is the read-side credit window run backwards: instead of the broker
granting the renderer permission to receive, the broker grants the renderer a byte budget to
*send into*, because a `MessagePortMain` has no `pause()`/drain of its own and nothing at the
transport layer would otherwise stop a hostile renderer posting bytes faster than the OS
socket drains (`security-model.md` T11b). The wire messages are `src/contracts/ipc.ts`'s
`WriteMessage`, `WriteAckMessage`, `WriteFailedMessage`, `WriteEndMessage` and
`WriteAbortMessage`. This section describes only the contract those types encode, not how any
particular broker or preload implements them.

- **The write window (`LIMITS.writeWindowBytes`, 256 KiB)** bounds how many bytes the renderer
  may have outstanding on one handle: posted via `WriteMessage`, not yet accepted into the OS
  socket's send buffer via a matching `WriteAckMessage`. A single `WriteMessage.chunk` must not
  itself exceed this many bytes; a caller with a larger buffer splits it into
  `writeWindowBytes`-sized or smaller pieces before posting, and posting an oversized chunk is
  a protocol error, not something the broker is obliged to accept, truncate, or buffer.
- **Ack coalescing.** `WriteAckMessage.bytesAccepted` is cumulative since the last ack on that
  handle and may be coalesced under the same `CREDIT_COALESCE_BYTES` threshold the read
  direction uses (`src/contracts/ipc.ts`): one number both directions agree on, per
  `code-guidelines.md` Rule 3, rather than a second constant that could drift from it.
- **The heartbeat (`WRITE_HEARTBEAT_MS`, 5 s).** While a write is posted and not yet accepted,
  the broker emits a `bytesAccepted: 0` `WriteAckMessage` at this interval. This is what lets a
  genuinely slow-but-healthy peer (a choked BitTorrent connection can legitimately stall for
  minutes) be told apart from a dead transport, whose failure mode is silence rather than an
  error (see section What the shim must do).
- **The silence timeout (`WRITE_SILENCE_TIMEOUT_MS`, 15 s).** Scoped to **outstanding writes
  only**, so it runs while at least one posted `WriteMessage` has not yet been resolved by a
  `WriteAckMessage` (including a heartbeat) or a `WriteFailedMessage`, and is cleared the
  instant nothing is outstanding on that handle. **It is not a whole-port idle timeout**: a
  socket with no write in flight (an ordinary request/response pause, or a choked peer between
  writes) has nothing armed and cannot trip it. Firing it is terminal for the write direction:
  both streams error and `closed` rejects with `'timeout'`. Deliberately more than double the
  heartbeat interval, so a heartbeat has a real chance to land first (`src/contracts/tests/ipc.test.ts`
  asserts the ratio).
- **No sequence number.** A `MessagePort` delivers in order without loss on this path, a
  `WritableStream`'s sink is never re-entered before the previous write settles, and write
  silence is terminal rather than something to resynchronise after, so nothing needs a
  sequence number to recover.

## TcpServer

> **Built at the broker layer, correcting the "not implemented" banner this replaced.** That
> version described the state before 2026-09-09. `listen()` is `src/broker/capabilities/net.ts`;
> the real `node:net` server adapter is `listenTcp` in `src/broker/adapters/node-adapters.ts`;
> bind policy is `src/broker/policy/bind.ts`. Accepted connections arrive as derived handles and
> the revocation cascade below is exercised against **real sockets**: revoking the grant makes the
> accepted socket's handle and the server's handle both reject `'revoked'` and puts a real RST on
> the wire (the client sees `ECONNRESET`).
>
> **Why the delivery shape is what it is** (A114). `TcpServer.connections` has to hand the
> renderer a fresh port *per accepted
> socket*, nested inside the server's own port, and none of the three delivery mechanisms that
> existed covered it: the control channel's structured-clone reply carries no transferable,
> `deliverPort` only answers a control-channel request, and a socket's dedicated port carried a
> **closed union** with no "here is a new handle and its port" shape.
>
> The accepted socket is **handed over immediately** rather than fetched on request:
> the alternative left every inbound peer waiting a round trip and
> briefly existing in the broker with no renderer end, which under seeding load reads as peers that
> connect and immediately drop. `src/contracts/ipc.ts` gained `AcceptedMessage`, **the only
> transferable member of `BrokerToRendererMessage`**, and that asymmetry is deliberate and load-
> bearing: transferables are permanently banned on the renderer → main path (electron#34905 loses
> them silently), and this is the main → renderer direction, the one that works.
>
> The handle-table mechanics below (`HandleKind: 'tcpServer'`) were written ahead of the accept
> code and are unchanged by it.

```ts
interface TcpServer extends Handle {
  readonly connections: ReadableStream<TcpSocket>
  readonly localAddress: string
  readonly localPort: number
}
```

- Incoming connections arrive as a **stream, not an event.** This is the clearest practical
  payoff of the streams decision: if the app stops reading `connections`, the broker stops
  *accepting* new connections, and the OS listen backlog itself applies pressure back to
  whoever is trying to connect. An `EventEmitter`'s `'connection'` event has no way to say
  "not yet": every accepted connection is delivered whether the app is ready or not, which
  is exactly the unbounded-growth failure mode design rule 3's "handles, not ambient
  authority" and the streams interface (`ADR-0008`) both exist to avoid.
- `connections` is created with `highWaterMark: 0`, so the broker never pre-accepts a
  connection the app has not asked for by reading. Each `read()` on the stream accepts
  exactly one pending connection.
- Sockets delivered through `connections` are **derived handles**: they inherit the server's
  grant (see section Revocation), and closing the server closes every socket it produced that is
  still open.
- The bound `localPort` is resolved before the acquisition promise for the server settles, so
  requesting `port: 0` (ask the OS to pick one) still yields a real, populated `localPort`,
  the same synchronous-property rule as `TcpSocket`.

### SecureTcpServer

`orivon.net.listenSecure` returns a `SecureTcpServer`: a `TcpServer` that serves TLS, with the
handshake in the broker ([`ADR-0120`](../decisions/ADR-0120-an-app-serves-tls-on-its-own-listener-terminated-in-the-broker-with-its-own-certificate.md)).
`capability-api.md`'s `SecureListenOptions` is what the app may ask it for.

```ts
/**
 * What an accepted secure connection's handshake established, captured when
 * it completed and never updated afterwards.
 */
interface AcceptedHandshake {
  /** True only when the listener asked for a client certificate and the client's chained to a trusted root (its `ca`, or the built-in roots without one); false otherwise. */
  readonly authorized: boolean
  /** The runtime's code for why the client's certificate failed; present only when `requestCert` with `rejectUnauthorized: false` let such a connection through. */
  readonly authorizationError?: string
  /** The protocol ALPN settled on, or false when none was offered or none agreed. */
  readonly alpnProtocol: string | false
  /** The CLIENT's certificate, or null when none was asked for or none presented. */
  readonly peerCertificate: PeerCertificate | null
  /** The name the client sent through SNI, or false when it sent none: Node's `tlsSocket.servername`. */
  readonly servername: string | false
}

/** Plaintext on `readable`/`writable`, exactly as an accepted `TcpSocket`'s, plus what its handshake established. */
interface AcceptedSecureSocket extends TcpSocket, AcceptedHandshake {}

interface SecureTcpServer extends TcpServer {
  readonly connections: ReadableStream<AcceptedSecureSocket>
}
```

- **A connection arrives only once its handshake has completed.** `connections` has
  `highWaterMark: 0` and each read delivers one established connection, as `TcpServer`'s does.
- **The broker runs the handshakes of waiting connections ahead of the app's reads**, a bounded
  number at a time per listener (16, *provisional*), each within `LIMITS.secureHandshakeMs`. The
  connections waiting for a handshake, and the established ones waiting for a read, sit in the
  listener's one bounded accept queue.
- **A connection whose handshake fails or runs out of time is reset and never reaches the app.**
  `orivon://report` counts it and keeps the last error code; no event or stream of them is
  delivered to the app.
- **The handshake's facts are plain data**, captured once (the general rule above). They cross to
  the renderer on `AcceptedMessage.handshake`, which a plain listener's connections do not carry.
- **Derived handles**, as `TcpServer`'s: they inherit the server's grant, and closing the server
  closes the sockets it produced that are still open.

## UdpSocket

> **Implemented, correcting the "not implemented" banner this replaced.** That version described
> the contract-only landing of 2026-09-07's first hours; the implementation landed the same day.
> `udp.bind` policy: `src/broker/policy/bind.ts`. The `node:dgram` adapter: `src/broker/adapters/
> udp-adapter.ts`. The relay pumping datagrams between the OS socket and the renderer's dedicated
> port: `src/broker/transport/relay/datagram.ts`. Reachable from a real page as
> `window.orivon.net.udpBind`, built in the main world by `src/preload/surface/main-world-udp.ts`'s
> `buildUdpSocket` and wired through `src/broker/index.ts`'s `udpBind`. Reachable does not mean
> granted: a page's call answers `'denied'` unless its origin holds a `udp.bind` grant.

```ts
interface Datagram {
  data: Uint8Array
  address: string
  port: number
  family: 'IPv4' | 'IPv6'
  ttl?: number
}

interface UdpSocket extends Handle {
  readonly datagramTtl?: true
  readonly readable: ReadableStream<Datagram>
  readonly writable: WritableStream<Datagram>
  readonly localAddress: string
  readonly localPort: number
  readonly droppedInbound: number
  readonly droppedOutbound: number
}
```

- Message-oriented, not byte-oriented: this mirrors `WebTransport.datagrams` rather than a
  `Duplex`. One `Datagram` chunk is exactly one UDP packet, on both `readable` and `writable`;
  the broker never splits or coalesces a datagram.
- `localPort` is resolved and populated at acquisition. **This is what removes the
  synchronous-`address()` problem** that the week-0 spike's `dgram` shim had to work around with
  a cache filled in by the `'listening'` event. Under this contract there is no cache to
  fill, because the value is already there when the handle is returned.
- **Datagram loss is expected, and unsignalled as an error.** If the app is not reading fast
  enough and the `readable` internal queue is full, further inbound datagrams are dropped and
  `droppedInbound` increments, with no error, no rejected promise and no dropped-datagram event.
  This is stated explicitly because it is the one place in this document where "backpressure"
  means *discard the data* rather than *slow the sender down*: UDP already has no delivery
  guarantee, and DHT/tracker traffic is designed to tolerate loss. Buffering to avoid losing a
  datagram would convert a protocol built to tolerate loss into an unbounded memory growth
  path, the exact failure this whole document exists to prevent.
- **The inbound window has two bounds, and needs both.** A count
  (`LIMITS.inboundDatagramWindow`) and a byte total (`LIMITS.inboundDatagramWindowBytes`);
  whichever is exhausted first starts the dropping described above. A count alone is not
  enough: a count large enough for real DHT traffic has a worst case of
  count x `maxDatagramBytes`, far more memory than a TCP socket may pin. A byte bound alone has
  the mirror-image worst case: a flood of one-byte datagrams, a million messages inside a
  megabyte. See `src/contracts/ipc.ts`'s `DatagramCreditMessage`.
- **Outbound loss is counted too, and this is a deliberate asymmetry with every other failure in
  this document.** A datagram the broker does not send (a destination neither the granted `udp.send`
  patterns nor a `udp.send.lan` grant authorise, an oversized payload, an OS refusal) increments `droppedOutbound`
  and does **not** reject the write. Rejecting the sink's promise is the only way a
  `WritableStream` can report one failed write, and it errors the stream permanently; a DHT peer
  list routinely names addresses outside a grant, so the first excluded peer would kill a working
  swarm. Counting keeps `denied` uniform as well: the app learns *that* a send was dropped, never
  which pattern excluded it (section Errors). Not yet confirmed; `open-questions.md` A87.
- **`ttl` bounds one outbound datagram.** A whole number from 1 to 255, the IPv4 time to live or the
  IPv6 hop limit; left out, the system's usual one, and 1 for a multicast group. Another datagram of the same
  socket never leaves with it: it is sent alone, after every earlier send has reached the system, and the usual
  limit is back before the next one goes. A value outside the range, any value for a destination reached
  through a tunnel or a proxy, and on Windows any value for an IPv6 address is a refusal, counted
  like any other unsent datagram. `datagramTtl` on the socket says that this browser applies it.
- **Multicast and broadcast need a grant of their own**, `udp.discovery`, and a socket bound for
  the network: `joinGroup`, `leaveGroup`, `setMulticastInterface`, `setMulticastLoopback`
  (`UdpMulticast`, `src/contracts/datagram.ts`). A socket that holds a group or a shared port
  closes `revoked` when that grant is withdrawn.

## FileHandle

> **Where this shape stops today.** `orivon.fs.open` and `orivon.fs.userSelected`'s FILE shape
> both produce the `FileHandle` below (`src/broker/capabilities/fs.ts`,
> `src/broker/adapters/node-fs-adapter.ts`): positional `read`/`write` (no implicit cursor,
> confined once at open time), `stat`, `truncate`, `sync`, and real WHATWG `readable()`/
> `writable()` streams over the same fd, sharing one `FailableFileHandle` shape and one set of
> handle-scoped control cases in `src/broker/transport/dispatch/fs.ts`. **A page's
> `readable()`/`writable()` are not those streams**: no port carries a file's bytes the way
> `net.connect`'s byte pump does for `TcpSocket`, so the page builds both from its handle's
> positional `read` and `write` (`src/preload/surface/main-world-files.ts`).
>
> The FOLDER shape, a `DirectoryHandle` (described in `src/contracts/handles.ts`'s own doc
> comment, not repeated as a section here), reaches a page over nine `fs.dir*` control-channel
> methods, with `fs.dirOpen` resolving files inside it through the same mechanism as `fs.open`.
> Its `watch` travels as `fs.dirWatch`, and a page reads it by asking (`fs.watchNext`, a call that waits and uses none of
> the app's running operations). A watch ends with its folder handle, the pick, the session and the page.
> **Provisional:** its method set is not yet confirmed (A167 item 2, A195). A picked path is
> confined to what was picked, persists across a restart, and is revocable from the settings
> list; section Revocation's cascade covers both shapes.

```ts
interface FileStat {
  size: number
  isFile: boolean
  isDirectory: boolean
  mtimeMs: number
  mode?: number          // permission bits, on the app's own files only
}

interface FileHandle extends Handle {
  readonly name?: string                                                  // the file's basename, never a path
  read(opts: { position: number; length: number }): Promise<Uint8Array>   // short read at EOF
  write(opts: { position: number; data: Uint8Array }): Promise<number>    // returns bytes written
  readable(opts?: { start?: number; end?: number }): ReadableStream<Uint8Array>
  writable(opts?: { start?: number }): WritableStream<Uint8Array>
  stat(): Promise<FileStat>
  truncate(length: number): Promise<void>
  sync(): Promise<void>
}
```

- **`name` is the file's basename and nothing else**: the last segment of the path the handle is
  open on, with no folder and no separator. For a picked file it is the name the person's file
  has (`movie.mkv`), so an app can tell what was chosen and read its extension; it never reveals
  where the file lives (`security-model.md` T1/T10). It is optional on the type, provisionally:
  it becomes required once every implementation sets it, and until then an app treats an absent
  name as unknown.
- Positional `read`/`write` mirror `fs.promises.FileHandle` and match what a torrent writer
  actually does: piece *N* is written at offset `N × pieceLength`, not appended sequentially.
  The stream factories (`readable`/`writable`) serve the bulk-transfer paths, such as feeding
  `<video>` from a downloaded region (the range-capable custom-scheme
  media path).
- **`position` is explicit and required on every positional call, and there is no implicit file
  cursor on this handle.** A cursor is mutable state shared across an async IPC boundary,
  which is a race the instant two writes to the same handle are in flight at once, and a
  torrent writer routinely has many pieces in flight concurrently. Node's familiar
  `position: null` "use the current cursor" form is presented by `orivon-node-shim`, which
  owns and advances a local cursor itself and always sends an explicit `position` underneath.
  **This is a deliberate, recorded deviation from design rule 1** ("mirror Node's shapes"):
  the shim absorbs the difference, so no app-facing code changes, but the durable interface
  underneath does not carry Node's shared-cursor hazard forward.
- Paths are resolved and confined to the app's files directory **in the broker, never trusted
  from the renderer.** `..` segments, absolute paths, and symlinks that would escape the
  confinement are rejected with `denied` (`security-model.md` T1/T10).
- Writes are checked against the running per-origin quota counter (`capability-api.md` A9 section 3)
  before they land; exceeding it yields `limit`.
- **Exception to the revocation cascade:** a `FileHandle` obtained through
  `orivon.fs.userSelected` is authorised by the user's one-time OS picker choice, not by the
  standing `fs` grant. Revoking the `fs` capability does **not** close a handle obtained this
  way, but it also does not survive an app restart; it is a session-scoped exception, not a
  standing grant of its own. Stated explicitly here because section Revocation's cascade rule would
  otherwise silently and incorrectly include it.

## IdentityHandle

`orivon.id.requestIdentity({ kind: 'nostr' })` is the only thing that returns one. It is an alias of the wallet code `NOSTR_0_1`
asked under the calling origin: one ordinary question for the `public-key` and `sign` rows, the rows `window.nostr` and
`orivon.use('NOSTR_0_1')` read, so the handle holds no key or grant of its own and a switch on the site's Uses page ends all three.
The page-side handle is built over `use.request` and `use.call` (`src/preload/surface/main-world-socket.ts`); the Account, not the
broker, serialises and signs (`src/packages/coin-lib/nostr/`). The per-origin identity is a different surface: `orivon.id.publicKey` and
`orivon.id.sign` reach the broker through `src/broker/transport/dispatch/id.ts`, over the P-256 key math in
`src/broker/policy/derive.ts`. `src/packages/coin-lib/nostr/kind-screening.ts`'s table sets how loud the question is and never skips it; it is a UI
hint, not the enforcement boundary.

```ts
interface IdentityHandle extends Handle {
  readonly kind: string                          // e.g. 'nostr'
  publicKey(): Promise<Uint8Array>                // the Account's Nostr key for this origin, the one window.nostr answers
  signEvent(event: object): Promise<object>       // structured; the Account serialises it, the kind sets the tone of the question
}
```

- No `readable`/`writable`, because an `IdentityHandle` is not a byte channel. It is modelled as a
  handle because it is revocable and origin-scoped like every other capability, not because
  it streams anything.
- **No raw-bytes signing oracle.** Restated here as a binding contract rule, not just a note
  in `capability-api.md`, so it cannot be quietly reintroduced by a future implementation
  detail: `signEvent` takes and returns a structured event *object*, and the broker itself
  performs serialisation. An interface that accepted pre-serialised bytes to sign would let a
  compromised client sign literally anything under the user's identity.
- Every signature asks the person. The kind only sets the tone of the question: kinds 0, 3, 5,
  10002, 22242 and any delegation event are high, 1/6/7 low.
- `signEvent` takes NIP-01's `created_at`, `kind`, `tags` and `content` and no other field: an event that names a key is `invalid`
  before anything is asked, so a page cannot choose the key it signs as. The answer carries `id`, `pubkey` and `sig`.
- NIP-44 is not a member. It stays on the code, where `encrypt` is a right apart from signing.
- A refused call leaves the handle open: the person's Reject, a function never given and a right taken back are all `denied`, and the
  page cannot tell which. The handle ends only when its key is gone: `closed` then rejects `revoked` and later calls reject
  `revoked`. It tells the two apart by asking for the key once more, which draws neither a sheet nor a question, so a Reject never
  costs a person their handle. `close()` resolves `closed`, and later calls reject `closed`.
- `close()` releases *this app's* reference to the handle. It does **not** disconnect the
  named identity from the origin, since disconnecting an identity is a user-initiated action in
  browser chrome, not something an app can trigger by closing its own handle. Without this
  rule, an app could force a fresh connect on demand by closing and immediately
  re-requesting, which is exactly the prompt-fatigue outcome named identities exist to avoid.

## BareWorker

> **Provisional**, with the whole of `orivon.bare` (`capability-api.md` section `orivon.bare`): only the Node shim holds
> one, and the handle goes away when no listed app needs a process. It is the one handle here that is an
> operating-system process of the person's own computer, running outside every broker rule; the section Stopping below
> is what keeps that process from outliving what authorised it.

```ts
interface BareWorker extends Handle {
  readonly readable: ReadableStream<Uint8Array>   // the IPC connection, from the worker (file descriptor 3, its `Bare.IPC`)
  readonly writable: WritableStream<Uint8Array>   // the IPC connection, to the worker
  readonly stdin: WritableStream<Uint8Array>
  readonly stdout: ReadableStream<Uint8Array>
  readonly stderr: ReadableStream<Uint8Array>
  kill(signal?: 'SIGTERM' | 'SIGKILL' | 'SIGINT' | 'SIGHUP'): Promise<boolean>
  exit(): Promise<BareExit>
}

interface BareExit {
  readonly code: number | null     // null when a signal ended the process
  readonly signal: string | null   // null when it exited on its own
}
```

- `orivon.bare.run()` resolves **after** the process has started and its five streams are connected, as a
  `connect()` resolves after the handshake. There is no `spawn` event and no observable "starting" state.
- **The IPC streams are raw bytes with no framing**: the page and the worker, and the protocol they speak, decide
  where a message ends. The three stdio streams are the worker's `stdin`,
  `stdout` and `stderr`, and carry no meaning of their own to Orivon.
- **`exit()` is a method that returns a promise, never a field.** A handle that crosses into a Worker keeps only its
  `closed` promise, so the code and signal must come from a call. It resolves with how the process ended, whatever ended
  it, a stop Orivon made included, so that a worker stopped by a revoked grant still reports the signal that ended it. It
  never rejects once `run` resolved.
- **`closed` resolves when the process has exited and every stream has reached a terminal state, however the process
  ended**: a crash or a non-zero code is not a failure of the handle, and `exit()` says which it was. It rejects
  `revoked` when the grant is withdrawn and when the worker's key leaves the allow-list. A stream the app never reads
  keeps `closed` pending, so an app that ignores `stdout` ends it with `stdout.cancel()` or `close()`.
- **`kill(signal)` signals the worker process, not its descendants**, and resolves `true` when the signal was sent and
  `false` once the process has exited; the default is `'SIGTERM'`. A platform with no such signal maps it to its nearest
  (Windows ends the process for any of them). What stops the whole tree is the stop sequence below.

### Close and half-close

| action | `readable` | `writable` | `closed` |
|---|---|---|---|
| `writable.close()` | open | closed: the worker's end reads end of input | pending |
| the worker closes its end of the IPC connection | ends (EOF, no error) | open | pending |
| both of the above | closed | closed | pending until the process has exited |
| the process exits | ends | closed, and a write afterwards rejects `closed` | resolves |
| `worker.close()` | closed | closed | resolves once the process has exited (stop sequence) |
| `writable.abort(e)` | errored | errored | rejects `reset`, the process stopped as `close()` stops it |
| grant revoked, or the key leaves the list | errored | errored | rejects `revoked`, the process stopped by the stop sequence |

Closing the writable side does **not** close the readable side, as `TcpSocket`'s: a worker that has read all the page
will send may still be answering. **The worker exits on its own when its end of the IPC connection closes**, which is
how a worker ordinarily ends and why `writable.close()` is the polite way to ask for it. `stdin` has the same half-close
of its own: `stdin.close()` is end of input to the worker's standard input and ends nothing else.

**Backpressure is the credit window of `TcpSocket`.** The relay has four ports: the IPC connection is one duplex port, as a
TCP socket's, and `stdin`, `stdout` and `stderr` each have a port of their own. Each port is its own credit window, with
the read window of section TcpSocket for the three readable streams and the write window of section Backpressure: write
direction for the two writable ones. A stream the app stops reading stops being read from the pipe, and the worker
blocks on its own write once the pipe's buffer is full, as a Node child process blocks on a `stdout` nobody drains.

### Stopping

Every end of a worker, whoever causes it, is the same sequence:

1. **The IPC connection is closed from Orivon's side**, so a worker that listens for it can finish and exit on its own.
2. **After `LIMITS.bareStopGraceMs` the process and every process descended from it are killed.** A worker that exited
   in the grace time is not killed. The grace time is provisional and is there so that a database the worker holds can
   finish a write; it never makes a stop wait longer.
3. `exit()` resolves and, once every stream has ended, `closed` settles.

The causes: the page calling `close()` or `kill()`; the handle being released, which is the page that started the
worker navigating away or closing (nothing else can reach it, so no worker outlives the page that holds it, and none
outlives the last page of its app); the grant being withdrawn; the worker's key leaving the allow-list at a fresh
read of it; a tunnel or proxy route being switched on for the app; and Orivon quitting. No worker outlives Orivon.

### Revocation

A grant withdrawn, or a key gone from a fresh allow-list, errors every stream of the worker with `revoked` at once and
rejects `closed` `revoked`, as any handle's, and then stops the process by the sequence above. **The process gets the
grace time, though the app's streams do not: the one place revocation is not abrupt all the way down.** The app has no
way left to reach the worker, so the grace time lets nothing past a withdrawn grant, and a worker killed in the middle
of a database write is a corruption the person pays for.

A **session teardown** (the page closing or navigating away) is the stop sequence and not a revocation: the streams
end and `closed` resolves.

### A worker can also die on its own

A crash, the system's out-of-memory killer and a signal sent from outside end the process with no stop of Orivon's: every
readable ends, every writable closes, `exit()` resolves with the code or the signal, and `closed` resolves. A worker
that cannot be started never becomes a handle: `run` rejects `unavailable` (the pinned runtime, the platform, a tunnel
or proxy route) or `invalid` (an entry that is not listed, a pack that is refused), and the process of a refused start
does not exist.

## Revocation: the cascade

- The broker maintains, per origin, a map from `grantId` to the set of live handle IDs it
  authorised.
- **Derived handles inherit the parent's grant.** A `TcpSocket` accepted from a `TcpServer`'s
  `connections` stream is registered as a child of both the server's grant *and* the server
  handle itself.
- On revocation of a grant, every handle in its set closes **immediately and abruptly**, not
  gracefully:
  - TCP: RST, not FIN. Any buffered unread or unsent data is discarded on both sides.
  - `closed` rejects with an `OrivonError` of code `revoked`.
  - Every promise the app is currently awaiting on that handle (a pending `read`, `write`,
    `connect`) rejects with `revoked`.
  - Every handle is refused from that moment. Idle files past a few hundred are closed, and their
    `closed` settles, over the following turns of the main thread, so that a hundred thousand of
    them do not stop the browser.
- **Immediate rather than graceful is provisional, and not separately ruled on.** The
  alternative, letting in-flight operations
  finish before tearing the handle down, has two costs: the revoke button in the UI would not
  mean what it visibly says ("this app can no longer do this," qualified by "...once it
  finishes what it's doing"), and completion time is entirely under the app's control, so a
  hostile or buggy app could keep a connection alive indefinitely simply by never finishing
  whatever it claims to be doing. The cost of immediate revocation is a discarded in-flight
  torrent piece, which is cheap to re-fetch from another peer.
- **A `BareWorker` is the exception to "abruptly, all the way down"**: its streams error `revoked` at once, and its
  process is then stopped by section BareWorker's stop sequence, with the grace time that section describes.
- Revocation is **idempotent** and safe to call against an origin holding zero live handles.
- **Exception:** `fs.userSelected` handles are not in any grant's set; see section FileHandle.

### Revocation is not a one-shot sweep

Closing the handles a grant authorised is not
sufficient on its own, because the sweep has an edge in time. An acquisition that passed the
policy check *before* the revoke and whose socket completes *after* it registers a live handle
under a grant the user has already withdrawn, and the permissions UI fires exactly one revoke, so
nothing sweeps again. Cancelling the in-flight operation is not enough either: cancellation
rejects the caller's promise and fires its `AbortSignal`, but cannot stop the work running to
completion.

**The broker therefore remembers which grants were revoked, per origin, and refuses to register
anything against them.** The set is bounded, like every other memory in the table. A capability
granted again after being withdrawn clears its entry; see `open-questions.md` A16 for the
`GrantId`-stability question this depends on.

### Revocation does not wait for teardown

The revoke call settles as soon as the app has
been told, that is, after the synchronous unlink and promise-rejection pass, and does *not* wait
for the injected teardown callbacks to finish. The broker awaits it on the UI thread to update the
permissions panel, and section What the shim must do rule 3 records that this transport's failure mode is
silence rather than an error, so a revoke that waited would leave the permissions UI stuck
mid-revoke with no timeout anywhere in the path. Teardown failures are reported out of band.

### Session teardown is not revocation

An app being closed, navigated away from, or
restarted takes *all* its handles, including the `fs.userSelected` ones a grant revocation cannot
reach, which is the other half of the section FileHandle exception, and what "does not survive a restart"
means. But it is **graceful**: FIN rather than RST, buffered writes flushed rather than discarded.
Nobody withdrew anything, and treating a user clicking a link away from a torrent app as a
revocation would reset every peer connection and drop a half-written piece on the floor.

Handles registered *after* a session teardown begins but before its teardowns complete are
refused. Without that, a picker callback resolving one tick late simply built a fresh table for a
dead origin, and the `fs.userSelected` handle it registered survived the session.

### A handle can also die on its own

Every path above is initiated by the app or by
the user. section TcpSocket's close table also requires `closed` to reject with `reset` when the peer
resets or aborts, which no app-initiated or user-initiated path can express, so the broker needs
an entry point for "this resource died underneath us", carrying the real `platformCode`. Without
it a peer RST is reported to the app as a clean, successful close, which is the *common* way a
socket ends.

The handle table does not itself model half-close. `closed` settles when the handle is released;
deciding that both directions have reached a terminal state is the socket layer's job.

## Limits (T11, T11b)

Enforced per origin, with defaults chosen against gate 4's measured numbers (100 concurrent
sockets exercised cleanly) with headroom:

| limit | default |
|---|---|
| concurrent open sockets (`TcpSocket` + `TcpServer` + `UdpSocket` + accepted connections) | 64 (`LIMITS.defaultConcurrentSockets`); a manifest may declare up to 512 (`LIMITS.concurrentSockets`, the ceiling) |
| concurrent open `FileHandle`s | 100,000 (`LIMITS.undeclaredResources.openFiles`), or what the origin's `resources` grant says; all origins share what the system's descriptor limit leaves the browser, and once that is used up an origin already holding 64 (`guaranteedFileHandles`) is refused `limit` with `EMFILE` ([`ADR-0141`](../decisions/ADR-0141-open-files-programs-threads-and-shared-memory-have-no-fixed-limit.md)). **Provisional** values |
| concurrent open `IdentityHandle`s | 64 |
| in-flight broker operations, **per origin** | 256 |
| per-socket read window (section TcpSocket backpressure `WINDOW`) | 1 MiB |
| per-socket write window (`LIMITS.writeWindowBytes`, section Backpressure: write direction) | 256 KiB |
| `orivon.secrets.encrypt` plaintext (`LIMITS.secretBytes`, `ADR-0033`) | 64 KiB. **Provisional**, AI-chosen |
| handshake of a `listenSecure` connection (`LIMITS.secureHandshakeMs`, `ADR-0120`) | 10 s, then the broker resets the connection. **Provisional**, AI-chosen |
| files in a worker pack (`LIMITS.barePackMaxFiles`, `ADR-TBD-a-listed-publishers-app-may-run-its-bare-worker-as-a-process`) | 20,000; a pack that lists more is refused `invalid`. **Provisional**, AI-chosen |
| bytes in a worker pack (`LIMITS.barePackMaxBytes`) | 512 MiB in all; a pack that is larger is refused `invalid`. **Provisional**, AI-chosen |
| a stopping worker's grace time (`LIMITS.bareStopGraceMs`, section BareWorker) | 3 s between the IPC connection closing and the process tree being killed. **Provisional**, AI-chosen |
| workers one origin runs at once (`LIMITS.bareWorkers`, section BareWorker) | 8; a ninth start is refused `unavailable`, naming the limit gate, and not `limit`. **Provisional**, AI-chosen |

Exceeding any of these yields `limit`.

**The write window is a quarter of the read window, not a symmetric 1 MiB, and that is deliberate.**
The read window already commits `concurrentSockets * readWindowBytes` = 512 MiB of worst-case
per-origin exposure at the ceiling; doubling that for a write window nobody asked for would be an unforced
increase to an aggregate this document already flags as unbounded rather than fixed
(`src/contracts/limits.ts`'s own comment carries the same reasoning).

**Two refinements to the table above, both provisional:**

1. **A `TcpServer`'s listening socket counts against the socket budget.** A listener
   is an open fd like any other, manifest `listen` patterns are port *ranges* rather than single
   ports, and leaving servers uncounted lets one origin hold unbounded listeners inside its
   declared range. Counting it is strictly more conservative and costs a real app one slot of its
   allowance.
2. **`IdentityHandle` gets its own budget**, 64. Uncapped, an unbounded row
   count is T11 whatever the row holds. It is a *per-kind*
   budget rather than a cap on total rows, because a total-row backstop has the failure mode
   backwards: identity handles, free to acquire and capped by nothing, would exhaust the total and
   leave the origin unable to open a single socket or file.

**The in-flight cap is per origin, and this is load-bearing rather than incidental.** A single
global counter would mean one origin holding 256 slow operations makes every *other* tab's
`orivon.*` call fail with `limit`, the T11b freeze arriving by a different route, and attributed
to the victim. **Past the in-flight cap an operation waits for a slot, in a per-origin FIFO
bounded in length (another `inFlightOperations`) and in time (10 s), then rejects `limit`.** What
T11b forbids is an unbounded queue on the broker's UI thread, which is precisely how one
misbehaving origin freezes every tab. A waiting operation runs nothing and holds only its own
arguments, so the number running never passes the cap, and one origin's queue never delays
another's (`src/broker/handles/README.md`, "The in-flight cap queues briefly").

## What the shim must do

The spike surfaced four failure modes that are easy to reintroduce if the lesson lives only
in `.claude/skills/orivon-electron/references/` (`webtorrent-and-node-deps.md`, `main-process-apis.md`). Promoted here to binding requirements on
`orivon-node-shim`:

1. **Shim completeness is measured against a dependency's actual call graph, never against
   this document's anticipated surface.** The worked example: `bittorrent-dht`'s RPC layer
   calls `net.isIP()` before every send. It is not a socket operation and is easy to omit
   from a design doc, but its absence made the DHT bind its listening socket successfully and
   then send nothing, ever, with no error and no warning. **No shim module may be declared complete
   without checking it against the real source of every dependency it serves**, not just
   against the methods this specification happened to anticipate.
2. **Error visibility through a polyfill must be louder than Node's default, never quieter.**
   The spike's `globals.js` polyfilled `process.nextTick` with `queueMicrotask` for API-shape
   compatibility; Node's real `nextTick` surfaces an uncaught exception thrown inside its
   callback to the process, but `queueMicrotask` does not route into the same handlers, so
   the exception vanished silently. Any polyfilled Node timing primitive
   (`nextTick`, `setImmediate`, microtask ordering) must be audited for this class of
   behavioural change and must route uncaught exceptions to a broker-visible log. API-shape
   compatibility alone is not sufficient for anything touching error handling in
   security-relevant code.
3. **Every reply-carrying message sent over a `MessagePortMain` needs an explicit timeout.**
   Gate 0 confirmed this transport's failure mode is total silence, not an error: a dropped
   transferable never arrives, and never throws. A promise awaiting a reply with no timeout
   hangs forever on exactly this failure.
4. **No transferables on the renderer → main path, ever, as an optimisation or otherwise.**
   Gate 0 confirmed [electron#34905](https://github.com/electron/electron/issues/34905):
   passing an `ArrayBuffer` in a `postMessage` transfer list renderer→main silently drops the
   message. Structured clone is the only mechanism on this path, and it is fast enough on its
   own (313-1134 MB/s measured, against a 1-5 MB/s product need).
5. Every synchronous Node accessor this shim presents (`socket.address()`,
   `socket.remoteAddress`, and equivalents) is served from a value captured at handle
   acquisition, per section TcpSocket and section UdpSocket above, never from a cache an event fills in
   later.
6. **The raw `MessagePortMain` never crosses into the main world.** The preload holds it in
   the isolated world and exposes only `contextBridge` closures over it (T17). This is a
   security rule, not a throughput optimisation left for later.

## Versioning

The versioned surface, subject to `orivonApiVersion` major-bump-plus-ADR rules once it
reaches 1, is: the `OrivonErrorCode` enum, the five handle interfaces in this document (`BareWorker` is provisional and outside it), and
the close/half-close semantics table. `platformCode` string values are explicitly **not**
part of the versioned surface; they may change as the underlying engine changes (Node errno
today, another host's equivalents later) without that counting as a breaking change to this
specification.

## Conformance checklist

Testable assertions build steps 2 (broker) and 3 (shim) should drive as TDD targets
(`test-driven-development` per the tooling table), not an exhaustive test plan:

1. Closing `writable` on a `TcpSocket` leaves `readable` open until the peer also finishes.
2. A `TcpSocket` whose read credit window is exhausted stops the broker from reading its
   underlying OS socket (verifiable by stalled `recv` on the native side).
3. A `UdpSocket` with a full inbound queue increments `droppedInbound` rather than growing
   the queue or raising an error.
4. Revoking a grant rejects every pending operation promise on every handle in its cascade
   with `revoked`, and rejects `closed` the same way.
5. A `FileHandle` path containing `..` is rejected with `denied` before any filesystem access
   is attempted.
6. A `denied` error never carries a `platformCode`, regardless of which rule caused it.
7. A `TcpServer` whose `connections` stream is not being read stops accepting new incoming
   connections at the OS level.
8. A handle ID from one origin's table is rejected, not silently ignored, when presented by
   a different origin.
9. `orivon.fs.userSelected()` handles remain open across an `fs` grant revocation, and do not
   reopen after an app restart.
10. A handle whose acquisition completes *after* its grant was revoked is refused, not registered.
11. `close()` is idempotent for any handle id, including one closed long enough ago that the
    broker no longer remembers it.
12. A peer reset rejects `closed` with `reset` and the real `platformCode`, not a clean resolve.
13. One origin holding the in-flight cap does not stop a different origin from operating.
14. Session teardown closes handles gracefully (FIN, writes flushed), unlike a revocation.
15. Closing `writable` on a `BareWorker` ends the worker's IPC input and leaves `readable` open, and a worker that
    exits on its own leaves `closed` resolved and `exit()` carrying its code.
16. Revoking a `BareWorker`'s grant errors its streams `revoked` at once, and its process, descendants included, is gone
    within `LIMITS.bareStopGraceMs` plus the time to kill it.

## Examples

One short example per handle type: what calling `src/contracts/handles.ts` from an app looks like.
Each assumes an app's ordinary environment, the `orivon` global the preload injects (`Orivon`,
`src/contracts/capability-api.ts`) with no import needed. The block below exists only so the snippets
typecheck standalone against `src/contracts/`; the rest assume it is prepended.

```ts
import type {
  Orivon, TcpSocket, TcpServer, UdpSocket, Datagram, FileHandle, IdentityHandle
} from '../../src/contracts/index.js'

declare const orivon: Orivon // the preload injects this; not written by app code
```

### Calling a TcpSocket

Connect, write with real backpressure, half-close, then keep reading: the peer-wire shape section
Close and half-close calls out.

```ts
async function talkToPeer(host: string, port: number, handshake: Uint8Array): Promise<void> {
  const socket = await orivon.net.connect({ host, port })

  // write() resolves only once the broker has accepted the bytes into the OS
  // send buffer. Awaiting it is what makes this write-side backpressure
  // instead of a fire-and-forget that could race ahead of the peer.
  const writer = socket.writable.getWriter()
  await writer.write(handshake)

  // Half-close, not socket.close(): FIN goes out, writable becomes closed,
  // but readable stays open. socket.close() would sever both directions and
  // drop whatever the peer still has to say.
  await writer.close()

  const reader = socket.readable.getReader()
  for (;;) {
    const result = await reader.read()
    if (result.done) break // peer sent its own FIN -- both sides now terminal

    // Draining one read at a time is what keeps the credit window moving:
    // each read that empties the queue is what lets the broker extend more
    // credit and keep pulling from the OS socket. Stop reading here and the
    // broker stops reading the socket too -- backpressure that reaches the
    // peer, not a buffer silently growing in the broker.
    handlePeerMessage(result.value)
  }

  await socket.closed // resolves once both directions have reached a terminal state
}

declare function handlePeerMessage(chunk: Uint8Array): void
```

### Calling a TcpServer

Accept by reading `connections`, not by listening for an event (section TcpServer).

```ts
async function acceptLoop(port: number): Promise<void> {
  const server = await orivon.net.listen({ port })
  const reader = server.connections.getReader()

  for (;;) {
    const result = await reader.read()
    if (result.done) break // server closed -- e.g. its grant was revoked

    // Deliberately not awaited: handle this peer concurrently and go
    // straight back to read(). read() is what keeps the broker accepting; a
    // slow handler should stall only its own connection, never new accepts.
    void handlePeer(result.value).catch(reportPeerError)
  }
}

declare function handlePeer(peer: TcpSocket): Promise<void>
declare function reportPeerError(err: unknown): void
```

### Calling a UdpSocket

Send a `Datagram`, read whatever comes back, and check `droppedInbound` (section UdpSocket).

```ts
async function queryDht(
  localPort: number,
  peerAddress: string,
  peerPort: number,
  query: Uint8Array
): Promise<void> {
  const socket = await orivon.net.udpBind({ port: localPort })

  const writer = socket.writable.getWriter()
  await writer.write({ data: query, address: peerAddress, port: peerPort, family: 'IPv4' })

  const reader = socket.readable.getReader()
  const result = await reader.read()
  if (!result.done) handleDhtReply(result.value)

  // Not a bug and nothing to retry -- there is no "which datagram" here,
  // only a count. Logged for visibility into how lossy this socket's been.
  if (socket.droppedInbound > 0) reportDroppedDatagrams(socket.droppedInbound)

  await socket.close()
}

declare function handleDhtReply(datagram: Datagram): void
declare function reportDroppedDatagrams(count: number): void
```

### Calling a FileHandle

Every call names its `position` (section FileHandle).

```ts
async function storePiece(pieceIndex: number, pieceLength: number, data: Uint8Array): Promise<void> {
  const file = await orivon.fs.open('downloads/example.torrent.part', 'r+')
  const position = pieceIndex * pieceLength

  const written = await file.write({ position, data })
  if (written < data.length) throw new Error(`short write at piece ${pieceIndex}`)

  // Read back from the SAME explicit offset to verify. There is no cursor
  // this could accidentally inherit from -- piece 41 may be mid-write
  // further down the file while this runs.
  const check = await file.read({ position, length: data.length })
  verifyPieceHash(pieceIndex, check)

  await file.close()
}

declare function verifyPieceHash(pieceIndex: number, data: Uint8Array): void
```

### Calling an IdentityHandle

`signEvent` takes and returns a structured event object (section IdentityHandle). `object` is loose
enough that a raw `Uint8Array` would still satisfy the signature: the rule against signing raw bytes
is enforced by what the broker does with the value, never by what TypeScript accepts.

```ts
async function publishNote(content: string): Promise<void> {
  const identity = await orivon.id.requestIdentity({ kind: 'nostr' })
  if (identity === null) return // no Account answers here; a person who declines is a rejection with code 'denied'

  const unsigned = {
    created_at: Math.floor(Date.now() / 1000),
    kind: 1, // text note -- asks the person, in the lowest tone; kind 0/3/5/22242 ask in the highest
    tags: [],
    content
  }

  // Structured object in, structured object out: the event is signed under the key `identity.publicKey()` names, which the
  // page may not write on the event.
  const signed = await identity.signEvent(unsigned)
  await publishToRelay(signed)

  await identity.close() // releases this app's reference; does not disconnect the identity
}

declare function publishToRelay(event: object): Promise<void>
```

## Reference

- `src/contracts/handles.ts`: these interfaces as TypeScript; `src/contracts/capability-api.ts`: the
  `orivon.net.*`, `orivon.fs.*` and `orivon.id.*` calls that acquire them.
- `docs/architecture/capability-api.md`: the parent specification; section v0 surface names these
  five handle types, section Throughput records the backpressure question this document answers.
- `src/contracts/bare.ts`: `BareWorker` and the rest of the provisional `orivon.bare` surface as TypeScript.
- `docs/decisions/ADR-0008-handles-are-whatwg-streams.md`: why streams, not `EventEmitter`
  or raw `MessagePort`, and the alternatives rejected.
- `docs/architecture/security-model.md`: T1, T10 (path confinement), T11/T11b (resource
  exhaustion, broker freeze), T11c (cross-origin handle forgery), T12 (resolved-address
  policy), T17 (port isolation).
- `docs/planning/spike-verdict.md`: what the week-0 spike measured with its `net` and `dgram`
  shims. The live shims, in `@orivon/shim`, present Node's `EventEmitter` and stream shapes,
  one layer up from what this document defines.
