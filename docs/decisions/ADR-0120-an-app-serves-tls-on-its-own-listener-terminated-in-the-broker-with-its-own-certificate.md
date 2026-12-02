# ADR-0120: An app serves TLS on its own listener, terminated in the broker with its own certificate

- **Status:** accepted
- **Date:** 2026-12-02
- **Type:** architecture
- **Decided by:** owner (that apps can serve TLS, with their own certificate, under the `tcp.listen` grants); AI recommendation accepted by default (the API's shape, failed handshakes only in `orivon://report`, the handshake deadline and the bound on handshakes in progress)

## Decision

`orivon.net.listenSecure(opts)` opens a listener exactly as `listen` does and serves TLS on it. The broker runs the handshake with
the encryption stack already in the shipped runtime, as it does for `connectSecure` ([ADR-0017](./ADR-0017-orivon-owns-the-app-http-path.md)),
and the app reads and writes plaintext. It resolves to a `SecureTcpServer`. The six parts:

1. **The method and its options.** `SecureListenOptions` is `listen`'s `port` and `scope`, and the options of Node's `tls.createServer`
   that the broker honours, under Node's names except `alpnProtocols` (Node's `ALPNProtocols`): `cert`, `key`, `pfx`, `passphrase`,
   `ca` (trust anchors for client certificates, replacing the built-in roots as Node's do), `requestCert` (default false),
   `rejectUnauthorized` (default true, meaningful only with `requestCert`) and `alpnProtocols`.
2. **The app's own certificate and key.** The app supplies `cert` and `key`, or `pfx`, as every Node server does; without one the call
   rejects `'invalid'`. Each value is bounded in size as `SecureConnectOptions`' are, and an oversized, malformed or unknown option
   rejects `'invalid'` naming the option, never its value; a listener's `ca` names the roots of its clients and is bounded tighter (64 KiB),
   and an empty `cert`, `key`, `pfx` or `ca` entry is refused. A bundle, or a key given with a passphrase, is opened first on a worker
   thread under a deadline (250 ms, *provisional*), because the cost of opening one follows the iteration count inside the file and the
   runtime does it on the broker's thread; one that takes longer rejects `'invalid'`. Key material crosses to the broker once, is held
   only in the listener's TLS context for the listener's life (the server object's own copies of the options are cleared once the context
   is built), and is never written to disk, logged or reported.
3. **The grant is `listen`'s own**: `tcp.listen.local` or `tcp.listen.network` by `scope` ([ADR-0034](./ADR-0034-listening-is-local-unless-the-app-declares-the-network.md)).
   There is no capability or manifest field of its own.
4. **Accepted sockets arrive after their handshake.** `SecureTcpServer.connections` delivers `AcceptedSecureSocket`s: plaintext on
   `readable`/`writable`, plus what the handshake established, captured once (`AcceptedHandshake`): `authorized`, `authorizationError`,
   `alpnProtocol`, `peerCertificate` (the client's, or null) and `servername` (the name the client sent through SNI, or false). The
   fields reach the renderer on `AcceptedMessage.handshake`. A client that asked for a certificate and failed verification with
   `rejectUnauthorized: true` never reaches the app.
5. **A handshake deadline**: `LIMITS.secureHandshakeMs`, 10 s (*provisional*), is the longest a client may take before the broker
   resets the connection, so a client that never finishes cannot hold a place.
6. **Failed handshakes stay in the broker.** A connection whose handshake fails or runs out of time is reset and never reaches the app.
   `orivon://report` counts them and keeps the last error code.

Not offered in this version: several certificates chosen by SNI, replacing the certificate of a running listener, and session-ticket
and resumption options. The listener offers no resumption at all, so a client certificate that was asked for is presented in the
handshake that reports it: the runtime reports a resumed TLS 1.3 session as verified, which would read as `authorized` for a client that
sent no certificate.

**How the broker does it.** It hands each accepted plain socket to the runtime's own server-side TLS, configured once at `listenSecure`
time from the app's options, so bad credentials fail the call and not every later handshake. At most 16 handshakes run at once per
listener (*provisional*); the rest wait in the listener's existing bounded accept queue, and established connections wait there too
until the app reads them. No remote address may have more than 8 connections waiting or handshaking at once (*provisional*): its
further arrivals are reset and counted as failed handshakes.

## Context

`orivon.net.listen` gives an app plain sockets. TLS exists only outbound: `connectSecure` runs the handshake in the broker, and nothing
in the surface serves it. The Node shim says so in its two throws, `https.createServer` (`src/shim/http/https.ts`,
`src/shim/http/unsupported.ts`) and `tls.createServer`, so a Node app that serves HTTPS cannot run. Such an app serves HTTPS to the
network, or to clients that refuse plain HTTP. The fix is the server side of what ADR-0017 did for the client side.

## Alternatives considered

- **A TLS stack in JavaScript inside the app, over plain `listen`.** Rejected for the reason ADR-0017 gives: the mature pure-JavaScript
  options are dated and unaudited for this use, and a subtly wrong handshake looks like a correct one until it is exploited, in code the
  app ships, for every app. ADR-0017's rejection stands for the server side.
- **A capability or manifest field of its own.** Rejected: what a grant shows a person is who can reach the port, and TLS on top does
  not change that exposure. `https.connect` is separate from `tcp.connect` because its matching rule differs (by name, bound by
  certificate verification, instead of by resolved address). Here the check is the same port range and scope as `listen`'s, so a second
  grant would ask the person the same question twice.
- **Orivon issues the certificate (a certificate authority of its own, or ACME).** Rejected: clients hold no trust anchor for an Orivon
  authority, and Node compatibility needs the app's own certificate, which is what every ported server already loads.
- **Failed handshakes delivered to the app as Node's `tlsClientError`.** Rejected: any party that can reach the port drives them (a
  scanner, a client with the wrong trust store), an event has no backpressure, the socket is already gone when it fires, and Node
  requires no listener for it, so a ported app loses nothing. `orivon://report` counts them and keeps the last error code; a stream of
  them added later is additive.
- **One handshake at a time, started by the app's read.** Rejected: one client that never finishes would stall every read for the whole
  deadline. Handshakes of waiting connections run ahead of the app's reads, a bounded number at a time.

## Reasoning

The security-critical part, the handshake, runs in the runtime's own TLS module, which is maintained by someone else and already ships
(Rule 6, as in ADR-0017). The app keeps what only it can decide, which certificate to serve, as every Node server does, and Orivon adds
no new dependency. The grant stays what it was because the exposure is what it was: the same ports, reachable by the same programs.
Making the handshake precede delivery keeps `connections` a stream of established connections, so an app's accept loop is the one it
already writes for `listen`, and backpressure still applies.

## Consequences

- The key crosses IPC once and lives in the broker's secure context for the listener's life. It is never logged, reported or persisted.
- Handshake cryptography runs on the broker's own thread, so the per-listener bound and the deadline are what keep a flood on a
  `network` listener from becoming a freeze of every tab (`security-model.md` T11b).
- `orivon://report` shows each TLS listener: port, scope, certificate subject and expiry, handshake failures and the last error code,
  never key material.
- Orivon does not judge the certificate the app serves. A self-signed or expired one is the app's own choice, as it is for any Node server.
- The shim refuses `SNICallback`, `addContext`, `setSecureContext` and the ticket options by name, with an error that says what is not
  offered, and does not ignore them.
- `src/contracts/` changes, so it merges as its own PR before any implementation. Until the broker side lands, the method is typed and
  not callable in this build.

## Reversibility

- **Cost to reverse:** moderate: the method is durable surface, so removing it breaks every app written against it. SNI contexts and
  certificate replacement are additive.
- **What would make us revisit:** an app that needs several certificates on one port, or handshake load showing on the broker's thread.
