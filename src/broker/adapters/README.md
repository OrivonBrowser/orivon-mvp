# `src/broker/adapters/`: the seam where a decision becomes real I/O

**What lives here.** The Node implementations injected into `createBroker`: dialling a TCP or
TLS socket, binding a UDP one, resolving a host, reading and writing files, and tearing a socket
down. This is the only place in the broker a real address is dialled or a real path opened
([`ADR-0015`](../../../docs/decisions/ADR-0015-the-broker-is-organised-by-job.md)), so an
auditor asking what the program can reach starts here. `atomic-write.ts` is the plain-Node I/O
helper every store under `src/main/` and `src/broker/grants/` writes its small JSON files
through: a sync `writeFileAtomic` and an async `writeFileAtomicAsync`, both temp-file-then-rename. `groupNewFiles` makes the new files a caller names durable together when it closes ([`DESIGN.md`](DESIGN.md)). `write-behind.ts` has `writeFileBehind`, the same whole file with the disk's confirmation off the main thread, and what a start puts right after a power cut.

`closed-port.ts` keeps one loopback port free of every listener, which a connection to a port held for another principal is dialled at in its place.

`open-regular.ts` opens the path an app named without waiting on it, and refuses what is neither a file nor a folder.

`folder-watcher.ts` is the system half of `DirectoryHandle.watch` ([`DESIGN.md`](DESIGN.md) section Watching a folder).

`dns-classic.ts` puts one DNS question to the system's servers and `dns-https.ts` carries one over an app's route ([`../dns/`](../dns/) writes and reads the messages).

`tls-listen-adapter.ts` serves TLS on the listener `node-adapters.ts`'s `bindTcpServer` opens, `accept-queue.ts` is the bounded accept queue both share, and `credential-probe.ts` opens a PKCS#12 bundle or an encrypted key on a worker thread, under a deadline, before the main thread loads it (for `tls-listen-adapter.ts` and `tls-adapter.ts` alike). `computer-roots.ts` adds the roots this computer's own store holds to what a dial to a peer on the internet trusts.

**What it depends on.** `node:net`, `node:tls`, `node:worker_threads`, `node:dgram`, `node:dns/promises`, `node:fs`,
`node:fs/promises`, `node:stream`, [`../broker-contracts.ts`](../broker-contracts.ts),
[`../policy/connect.ts`](../policy/connect.ts) and
[`../policy/bind-scope.ts`](../policy/bind-scope.ts), for the addresses a scope and family bind.

**What it must never import.** `electron`; this layer is the *Node* seam, not the Electron one
([`../transport/`](../transport/) is where Electron lives). Nothing here may make a policy
decision; it performs one already taken.

**Tied to Electron?** No `electron` import, but it is the engine-specific layer: a different
engine would replace this directory and leave [`../handles/`](../handles/) and
[`../policy/`](../policy/) untouched
([`ADR-0002`](../../../docs/decisions/ADR-0002-capability-api-is-the-durable-asset.md)).

**Owner stream.** `broker`.

## Design notes

**One deadline bounds a whole dial, and the addresses race.** `dialTcp` and `createDialTls` hand
their resolved addresses to `staggered-dial.ts`, which alternates the families, starts the next
address 250 ms after the last (at once when one fails), and stops everything at the first
success or at one 30 s deadline. A deadline per address multiplies: four addresses that drop
packets would cost 120 s, past the renderer's 35 s budget for a `net` call, and the app would
get a bare transport timeout instead of the broker's `timeout`. A TLS dial stops at a failure
past the connect, because the next address would answer the same.

**A dial can leave from a chosen port, and the adapter does not decide whether it may.** `Dial`'s optional fourth argument is that port, and `dialTcp` binds every attempt to it. The
addresses still race; one refused the port because another attempt holds it (Windows lets one socket have it at a time) is tried again once that attempt is over. A port in use fails as `limit`, `EADDRINUSE`.

**`nodeFs.readFile` copies rather than views its buffer.** A Node Buffer can be a window into a
shared pool slab, and structured clone (the path this value takes to the renderer) sends a
view's whole backing `ArrayBuffer`, so a view could hand the page bytes it never read.
`fs/promises.readFile` allocates exact-size today, but that is an unspecified Node detail; one
`memcpy` removes the dependence on it.

**UDP (`udp-adapter.ts`).** The inbound queue drops rather than queues past its window, in
`readableOf`, the one point that can read `controller.desiredSize`; a byte high-water mark with a
per-datagram floor enforces both the byte and the count bound (A86). `send` resolves a
`SendOutcome` and never throws, since a rejection would error the app's `WritableStream` for good
(A87). The code comments have the arithmetic. In front of that queue is the system's own, which holds what arrives while
this process is busy: `udp-receive-buffer.ts` asks for it, for a bound socket and for a route's datagram channel alike. It
is the system's memory, outside the per-origin figures of `LIMITS`, and fills only while this process is not reading.

**The interface a bind opens follows its scope, and only `'network'` widens.** `listenTcp` and
`bindUdp` take the scope the broker chose: `'local'` binds `127.0.0.1` or `::1`, `'network'`
binds `0.0.0.0` or `::`, and any other value binds loopback. `localAddress` reports what was
actually bound.

**`'both'` is two sockets, one per version, on one port, never one dual-stack socket**
(`family-bind.ts`). Loopback needs two anyway, and an IPv4 peer then keeps its IPv4 address. One
handle holds both and counts once against the socket limit.

**The process's limit of open files** (`descriptor-limit.ts`) is read once, when the broker is built: `/proc` on
Linux, `process.report` on macOS (no higher than the 10,240 the system gives a process), the C runtime's 8,192 on Windows.

**A datagram with its own `ttl` is sent alone** (`udp-hop-limit.ts`): the option is per socket
and read when the packet leaves, after Node's address lookup and any queue.

**Multicast** (`udp-multicast.ts`) only calls the system: which group, card and destination are allowed is
decided above it.

**Clean closes.** `destroySocket`'s drain deadline and the reason a file's `destroy` has none:
`CLOSE_DRAIN_TIMEOUT_MS`'s doc in `node-adapters.ts`, and `open-file.ts`'s `openFile` doc.

**TCP and TLS sockets are wrapped in WHATWG streams by hand (`socket-streams.ts`), not by
`node:stream`'s `Duplex.toWeb`.** That adapter's own `finished()`-driven bookkeeping has a
confirmed, currently-unfixed Node engine bug
([nodejs/node#63761](https://github.com/nodejs/node/issues/63761)): under socket teardown churn
it can throw a bare `TypeError` (`Cannot read properties of undefined (reading 'error')`) out of
a socket's own async completion, with nowhere for `dialOne`'s, `wrapAccepted`'s or
`tls-adapter.ts`'s `dialOneSecure`'s caller to catch it -- taking the whole Electron main process
down through `index.ts`'s `uncaughtException` policy. A `TLSSocket` is a `net.Socket`
(`tls-adapter.ts`'s own header), so the same pair of functions covers both without a TLS-specific
copy. `socket-streams.ts`'s own readable/writable pair tracks one local `settled` flag per
direction instead, so a racing `reader.cancel()`, `writer.abort()` and the handle table's own
`destroySocket` call can never reach a second `controller.close()`/`controller.error()` call.
One behavioural difference this carries: a write after our own side has ended is reported deterministically, from an up-front
`socket.writable` check (`WRITABLE_ALREADY_ENDED_CODE`), not inferred from an error shape Node's
old adapter happened to produce -- `../transport/relay/port-sink.ts`'s `isWritableAlreadyEnded`
checks for it.

**Our side of a connection stays open once the peer has ended its own**, as `handle-contracts.md`'s close table has it: a server
reads a request to its end and then answers it. A plain dial and a plain listener ask Node for that from the start
(`allowHalfOpen`). A secure connection is given it when its handshake is done, an accepted secure one when the app takes it, and
one a route opened when it is wrapped (`../route/routed-socket.ts`): before that, a peer that ends has left. So a connection is
over only when the app ends or closes it too, and `closeServer` does not wait for the ones a listener took.
