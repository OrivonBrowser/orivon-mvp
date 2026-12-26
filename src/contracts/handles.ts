// Transcribed from docs/architecture/handle-contracts.md. That document is the
// specification; this file must not diverge from it.
//
// handles.ts - What apps can get back
//
// ADR-0008: WHATWG streams are the durable interface. Node's shapes --
// EventEmitter sockets, `socket.end()`, an implicit file cursor -- are
// presented by orivon-node-shim one layer ABOVE this one, not here.
//
// ReadableStream, WritableStream and Uint8Array are ambient globals, available
// via tsconfig.json's lib: ["ES2023", "DOM", "DOM.Iterable"]. Every import
// below is a sibling, which scripts/guards/contracts-pure.mjs treats as fine
// and necessary.
//
// FOUR RULES THAT APPLY TO EVERYTHING BELOW. Each is a contract a future
// implementer will otherwise violate:
//
// 1. HANDLES ARE NEVER TRANSFERABLE. A MessagePort is transferable and carries
//    no sender identity, so a transferred handle would be a bearer capability
//    the broker cannot see. Handle tables are per-origin, and EVERY operation
//    re-checks ownership before it runs (security-model.md T11c). A handle ID
//    from one origin is rejected, not ignored, when presented by another.
//
// 2. EVERY HANDLE RECORDS THE GRANT THAT AUTHORISED IT, captured at
//    acquisition. That is what the revocation cascade walks
//    (handle-contracts.md's "Revocation" section): on revoke, every handle in the
//    grant's set closes immediately and abruptly -- RST, not FIN -- and every
//    promise the app is awaiting on it rejects with 'revoked'.
//
// 3. ANYTHING NODE EXPOSES SYNCHRONOUSLY IS RESOLVED BEFORE THE ACQUISITION
//    PROMISE SETTLES, and handed over as a plain, already-populated value.
//    Never a cache that starts empty and fills in from a later event. The
//    week-0 spike's dgram shim had to work around an `address()` backed by a
//    cache the 'listening' event filled (docs/planning/spike-verdict.md).
//
// 4. EVERYTHING IS ASYNC. Node constructs sockets synchronously; across an IPC
//    boundary nothing can be. There is no 'connect' event and no observable
//    "connecting" state -- the resolution of the acquisition promise IS the
//    connect event. The shim reconciles this by buffering.

import type { OrivonErrorCode } from './errors.js'
import type { Datagram, SendRefusal, UdpMulticast } from './datagram.js'
import type { DirectoryEntry, FileStat } from './fs-entries.js'
import type { FolderChange, FolderWatch, FolderWatchOptions } from './fs-watch.js'

export type { Datagram, SendRefusal }
export type { GroupOptions, UdpMulticast } from './datagram.js'
export type { DirectoryEntry, FileStat, FolderChange, FolderWatch, FolderWatchOptions }

/** The base every handle returned by `orivon.*` shares. */
export interface Handle {
  /** Opaque; per-origin, not forgeable across origins (security-model.md T11c). */
  readonly id: string
  /** Resolves on clean close; rejects with an OrivonError otherwise. */
  readonly closed: Promise<void>
  /** Idempotent. */
  close(): Promise<void>
}

/**
 * A connected TCP socket.
 *
 * CLOSE AND HALF-CLOSE (handle-contracts.md's "TcpSocket" section):
 *
 * | action              | wire | readable      | writable | closed         |
 * |---------------------|------|---------------|----------|----------------|
 * | writable.close()    | FIN  | open          | closed   | pending        |
 * | peer sends FIN      | --   | ends, no error| open     | pending        |
 * | both of the above   | --   | closed        | closed   | resolves       |
 * | socket.close()      | FIN  | closed        | closed   | resolves       |
 * | writable.abort(e)   | RST  | errored       | errored  | rejects 'reset'|
 * | socket.reset()      | RST  | errored       | errored  | rejects 'reset'|
 * | peer resets         | RST  | errored       | errored  | rejects 'reset'|
 * | grant revoked       | RST  | errored       | errored  | rejects 'revoked' |
 *
 * Closing the writable side does NOT close the readable side. That pairing is
 * Node's `socket.end()`, and half-close is load-bearing: a BitTorrent peer
 * connection sends a choke/interested handshake and keeps reading long after
 * it has stopped writing new requests. `closed` settles only once both
 * directions have reached a terminal state.
 *
 * BACKPRESSURE -- a credit window. The broker sends at most LIMITS
 * .readWindowBytes ahead of what the renderer has acknowledged consuming, and
 * when outstanding credit reaches zero it STOPS READING THE UNDERLYING OS
 * SOCKET rather than buffering in the main process. That propagates real TCP
 * backpressure to the remote peer; buffering in the broker would just move
 * unbounded memory growth from the renderer to the main process. See
 * ./ipc.js for the credit protocol and ./limits.js for the window size.
 */
export interface TcpSocket extends Handle {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
  /**
   * The RESOLVED address the connection actually reached, not the hostname the
   * app asked for. Required by security-model.md T12: manifest patterns are
   * checked against resolved addresses, and an app inspecting what it
   * connected to must see the same address the policy check saw, or
   * DNS-rebinding-style confusion becomes possible again one layer up.
   */
  readonly remoteAddress: string
  readonly remotePort: number
  readonly localAddress: string
  readonly localPort: number
  /** Toggles Nagle's algorithm. `on: true` disables it, sending small writes immediately. */
  setNoDelay(on: boolean): Promise<void>
  /** Enables TCP keepalive probes; `initialDelayMs` is the delay before the first one. */
  setKeepAlive(on: boolean, initialDelayMs?: number): Promise<void>
  /**
   * Cuts the connection at once: sends RST and drops everything not yet sent,
   * a write under way included, which rejects `'reset'`. `writable.abort()`
   * waits for that write, so it never returns while the other side has
   * stopped reading. Does nothing on a connection already closed, by `close()`
   * or by both halves ending. Through the person's proxy or tunnel only the
   * connection to the proxy is reset. `undefined` in a browser without it.
   */
  reset?(): Promise<void>
}

/**
 * The peer's certificate as a secure connection's handshake received it (the server's, or the client's on
 * a connection a listener accepted): plain data, captured once when the handshake completed (rule 3
 * above). The field names and formats are Node's own `tlsSocket.getPeerCertificate()` ones, so a ported
 * app's pinning or identity-checking code reads them unchanged. Public data the peer sent; no key
 * material is ever here.
 */
export interface PeerCertificate {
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
 * completed and never updated afterwards (rule 3 above).
 */
export interface SecureHandshake {
  /**
   * True when the certificate chained to a trusted root and named the host
   * it was verified against. A connection made with the default
   * `rejectUnauthorized` is never false here: failing verification refuses
   * it instead. False only when the app itself asked to proceed regardless
   * (`SecureConnectOptions.rejectUnauthorized`, ./capability-api.js).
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
export interface SecureTcpSocket extends TcpSocket, SecureHandshake {}

/**
 * A listening TCP server.
 *
 * Incoming connections arrive as a STREAM, not an event. This is the clearest
 * practical payoff of ADR-0008: if the app stops reading `connections`, the
 * broker stops ACCEPTING, and the OS listen backlog applies pressure back to
 * whoever is connecting. An EventEmitter's 'connection' event has no way to
 * say "not yet" -- every accepted connection is delivered whether the app is
 * ready or not.
 *
 * `connections` is created with highWaterMark: 0, so the broker never
 * pre-accepts a connection the app has not asked for by reading. Each read
 * accepts exactly one pending connection.
 *
 * Sockets delivered here are DERIVED HANDLES: they inherit the server's grant,
 * and closing the server closes every socket it produced that is still open.
 */
export interface TcpServer extends Handle {
  readonly connections: ReadableStream<TcpSocket>
  /**
   * Resolved before the acquisition promise settles, so requesting `port: 0`
   * (ask the OS to pick) still yields a real, populated value. Rule 3 above.
   * Reports which interface `listen`'s `scope` actually bound (ADR-0034):
   * `127.0.0.1` for `'local'`, `0.0.0.0` for `'network'`; `::1` and `::`
   * under `IpFamily` `'ipv6'` or `'both'` (./net-options.js); the chosen
   * address under `ListenAddress`.
   */
  readonly localAddress: string
  readonly localPort: number
}

/**
 * A bound UDP socket.
 *
 * Message-oriented, not byte-oriented -- this mirrors WebTransport.datagrams
 * rather than a Duplex. One Datagram chunk is exactly one UDP packet, on both
 * `readable` and `writable`.
 *
 * DATAGRAM LOSS IS EXPECTED AND IS NOT SIGNALLED AS AN ERROR. If the app is
 * not reading fast enough and the readable's internal queue is full, further
 * inbound datagrams are DROPPED and `droppedInbound` increments -- no error,
 * no rejected promise, no event. This is the one place in this file where
 * backpressure means "discard the data" rather than "slow the sender down":
 * UDP has no delivery guarantee, and DHT/tracker traffic is built to tolerate
 * loss. Buffering to avoid losing a datagram would convert a loss-tolerant
 * protocol into an unbounded memory growth path.
 */
export interface UdpSocket extends Handle, UdpMulticast {
  readonly readable: ReadableStream<Datagram>
  readonly writable: WritableStream<Datagram>
  /**
   * Reports which interface `udpBind`'s `scope` actually bound (ADR-0034):
   * `127.0.0.1` for `'local'`, `0.0.0.0` for `'network'`; `::1` and `::`
   * under `IpFamily` `'ipv6'` or `'both'` (./net-options.js); the chosen
   * address under `ListenAddress`.
   */
  readonly localAddress: string
  /** `true` where `Datagram.ttl` is applied; absent in a browser that ignores it. */
  readonly datagramTtl?: true
  /**
   * Resolved and populated at acquisition. THIS IS WHAT REMOVES THE
   * SYNCHRONOUS address() PROBLEM that the week-0 spike's dgram shim worked
   * around with a cache filled by the 'listening' event -- under this contract
   * there is no cache to fill, because the value is already there.
   */
  readonly localPort: number
  /** Count of inbound datagrams discarded because the app was not reading. */
  readonly droppedInbound: number
  /**
   * Count of OUTBOUND datagrams the broker did not send -- a destination
   * neither the origin's `udp.send` grant nor its `udp.send.lan` grant
   * authorises, an oversized payload, or a send the OS refused.
   *
   * A COUNTER RATHER THAN A REJECTED WRITE, and the asymmetry with every other
   * failure in this file is deliberate. A denied destination is ORDINARY
   * traffic for a P2P app: a DHT peer list routinely names addresses outside
   * what the user granted. A WritableStream can only report one failed write by
   * rejecting the sink's promise, which errors the stream permanently -- so
   * reporting the first excluded peer that way would kill a working swarm. The
   * write is accepted, the datagram is discarded, and this increments, exactly
   * as `droppedInbound` already does for the direction where the specification
   * had already accepted loss as normal.
   *
   * IT CANNOT BE USED TO MAP A GRANT. It counts; it never says which datagram
   * or why (../broker/errors.ts on 'denied': a denial that varied by reason
   * would turn the permission boundary into a probe target). An app that needs
   * to know a specific send failed compares this before and after -- which
   * tells it THAT one did, never which pattern excluded it.
   */
  readonly droppedOutbound: number
  /**
   * Every REFUSED outbound datagram, one SendRefusal per write the broker did
   * not send (open-questions.md A87). This is how a blocked send is reported
   * to the app -- `droppedOutbound` above is a count for code that never
   * thought to check it; this is the same visible-denial treatment every
   * other capability in this file already gets.
   *
   * NON-TERMINAL AND DROP-ON-FULL, matching `readable`'s own discipline
   * exactly: `write()` on `writable` still never rejects, so one address
   * outside the grant can never tear down a working socket, and an app that
   * never reads this stream loses nothing it had before -- `droppedOutbound`
   * still increments regardless. If the app is not reading fast enough and
   * this stream's internal queue is full, a new refusal is DISCARDED, not
   * queued, for the same reason DATAGRAM LOSS IS EXPECTED above: buffering
   * refusals the app is not consuming would just move the unbounded-memory
   * problem this file already refuses to accept elsewhere.
   */
  readonly refusals: ReadableStream<SendRefusal>
}

/**
 * One address `OrivonNet.lookup` resolved a hostname to (d-0030).
 *
 * `family` uses this file's own `Datagram.family` string convention
 * ('IPv4' | 'IPv6'), not Node's numeric `4 | 6` -- this layer does not
 * mirror Node's shapes (ADR-0008); presenting `dns.lookup`'s numeric
 * convention is `orivon-node-shim`'s job, one layer up, the same kind of
 * deviation `FileHandle`'s own doc comment already names for the file
 * cursor.
 */
export interface LookupAddress {
  readonly address: string
  readonly family: 'IPv4' | 'IPv6'
}

/**
 * An open file, confined to the app's files directory.
 *
 * POSITION IS EXPLICIT AND REQUIRED ON EVERY POSITIONAL CALL -- there is no
 * implicit file cursor on this handle. A cursor is mutable state shared across
 * an async IPC boundary, which is a race the instant two writes to the same
 * handle are in flight, and a torrent writer routinely has many pieces in
 * flight at once. Node's familiar `position: null` form is presented by
 * orivon-node-shim, which owns and advances a local cursor and always sends an
 * explicit position underneath. A DELIBERATE, RECORDED DEVIATION from the
 * mirror-Node's-shapes rule: the shim absorbs it, so no app-facing code
 * changes, but the durable interface does not carry Node's shared-cursor
 * hazard forward.
 *
 * Positional read/write match what a torrent writer actually does -- piece N
 * is written at offset N * pieceLength, not appended sequentially. The stream
 * factories serve the bulk-transfer paths, such as feeding <video> from a
 * downloaded region.
 *
 * Paths are resolved and confined IN THE BROKER, never trusted from the
 * renderer. `..` segments, absolute paths, and symlinks that would escape are
 * rejected with 'denied' before any filesystem access (security-model.md
 * T1/T10). Writes are checked against the running per-origin quota counter
 * before they land; exceeding it yields 'limit'.
 *
 * EXCEPTION TO THE REVOCATION CASCADE: a FileHandle obtained through
 * orivon.fs.userSelected is authorised by the user's one-time OS picker
 * choice, not by the standing `fs` grant. Revoking `fs` does NOT close it --
 * that half is unchanged.
 *
 * THE PICKED PATH PERSISTS ACROSS AN APP RESTART (owner decision, D-0007,
 * 2026-09-09) -- REVERSING this paragraph's own earlier claim that it did
 * not. It appears in the settings permissions list like any other grant and
 * is revocable from there like one, even though no `fs` grant authorised
 * it. Forgetting the choice at app close would mean a torrent app asks for
 * the same downloads folder on every single launch, which trains a person
 * to click through a picker dialog without reading it -- the opposite of
 * what asking at all is for.
 */
export interface FileHandle extends Handle {
  /** The basename of the file (for a pick, the name the person's file has): never a path or separator. Optional, provisionally, until every implementation sets it; absent means unknown. */
  readonly name?: string
  /** Short read at EOF, and of a `length` past `LIMITS.fileReadBytes`. */
  read(opts: { position: number, length: number }): Promise<Uint8Array>
  /** Returns bytes written. A handle opened to append (`a`, `a+` and the like) writes at the end of the file, whatever `position` says. */
  write(opts: { position: number, data: Uint8Array }): Promise<number>
  /** A stream over `[start, end)`, or the whole file when omitted. For bulk reads; see this interface's own doc. */
  readable(opts?: { start?: number, end?: number }): ReadableStream<Uint8Array>
  /** A stream that writes starting at `start` (default 0); on a handle opened to append, at the end of the file. For bulk writes; see this interface's own doc. */
  writable(opts?: { start?: number }): WritableStream<Uint8Array>
  stat(): Promise<FileStat>
  /** Sets the file's length, extending with zeros or discarding trailing bytes. */
  truncate(length: number): Promise<void>
  /** Flushes to durable storage. */
  sync(): Promise<void>
}

/**
 * A folder the user picked through `orivon.fs.userSelected({ directory:
 * true })` -- the other shape that picker can return, alongside
 * `FileHandle` for a picked file. See that method's own doc comment in
 * ./capability-api.js for why the two are separate interfaces rather than
 * one shape wearing two hats.
 *
 * Rooted at wherever the OS folder picker chose -- never the app's own
 * files directory (`OrivonFs`), and never a path the app itself supplied.
 * Every path this handle's own methods take is resolved and confined to
 * that root IN THE BROKER, never trusted from the renderer, exactly as
 * `OrivonFs` and `FileHandle` already confine theirs: `..` segments,
 * absolute paths, and symlinks that would escape the root are rejected
 * with 'denied' before any filesystem access (security-model.md T1/T10).
 * `path` is always relative to THIS root, never to the app's files
 * directory; omitting it on `readdir`/`stat` targets the root itself, and so
 * does '.'.
 *
 * SAME METHOD SET AS `OrivonFs`, MINUS `readFileSync`, `userSelected`, `utimes`
 * AND `chmod` (dates and modes are set on the app's own files only) --
 * deliberately, not by omission. `readFileSync`'s one narrow exception
 * (`OrivonFs.readFileSync`'s own doc comment) is justified by a ported
 * dependency reading ITS OWN startup config before anything else runs; a
 * user-picked folder is never that, so the exception has nothing to answer
 * here. `userSelected` nested inside an already-picked folder has no
 * meaning -- there is no second OS dialog to open relative to the first.
 * `open` is the one most worth having: it is what lets a torrent app write
 * pieces positionally into a chosen downloads folder, the motivating case
 * for this handle existing at all (D-0007).
 *
 * PERSISTENCE AND REVOCATION -- read together with `FileHandle`'s own doc
 * comment, which carries the full D-0007 reasoning; not repeated a second
 * time here. The picked root survives an app restart and is revocable from
 * the settings permissions list, and is NOT in the revocation cascade of
 * any `fs` grant -- the user's picker choice authorised it, not that
 * grant.
 */
export interface DirectoryHandle extends Handle {
  /** `kinds: true` as `OrivonFs.readdir`'s; `path` is then given as `undefined` or '.' for the folder itself. */
  readdir(path: string | undefined, opts: { kinds: true }): Promise<readonly DirectoryEntry[]>
  readdir(path?: string): Promise<readonly string[]>
  stat(path?: string): Promise<FileStat>
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<void>
  rm(path: string, opts?: { recursive?: boolean }): Promise<void>
  /** As `OrivonFs.rmdir`, on a folder inside this one. `undefined` on a browser without it. */
  rmdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, data: Uint8Array): Promise<void>
  /** Positional access rooted inside this folder -- same shape as `OrivonFs.open`, for the same reason: piece N of a torrent lands at offset N * pieceLength, not appended sequentially. */
  open(path: string, flags: string): Promise<FileHandle>
  /**
   * Hears changes inside this folder, other programs' included (./fs-watch.js), without asking again and again.
   * Rejects 'notFound' for a path that is no folder, and 'limit' past `LIMITS.watchedFolders`, on Linux with every folder
   * below a `recursive` one counted: an app then lists the folder from time to time instead. `undefined` on a browser without it.
   */
  watch(opts?: FolderWatchOptions): Promise<FolderWatch>
}

/**
 * A named identity the user has connected to this origin. No readable/writable:
 * it is not a byte channel, only revocable and origin-scoped like every other capability.
 *
 * NO RAW-BYTES SIGNING ORACLE. Binding contract rule: signEvent takes and
 * returns a structured event OBJECT, and the broker performs the
 * serialisation. An interface accepting pre-serialised bytes would let a
 * compromised client sign literally anything under the user's identity -- wipe
 * the follow list (kind 3), delete posts (kind 5), replace the profile (kind
 * 0), or authenticate to relays (NIP-42, kind 22242) -- and ADR-0003 excludes
 * export, so the user could not rotate away from it.
 *
 * EVERY signEvent SHOWS THE CONFIRMATION, kinds 1, 6 and 7 included: the
 * Account confirms each call that reaches it, and the kind sets only the tone
 * of the question (0, 3, 5, 10002, 22242 and any delegation event loudest).
 * The question that opened the handle covers 'public-key' and 'sign'; NIP-44
 * is a grant of its own and not a member of this handle.
 *
 * close() releases THIS APP'S reference and does NOT disconnect the identity
 * from the origin (a user action in browser chrome): otherwise an app could
 * force a fresh connect prompt by closing and re-requesting. `closed` resolves
 * on close(). A site switched off is not pushed to the page: the next call
 * rejects 'revoked', and `closed` rejects 'revoked' with it. A single refused
 * call -- the person's Reject, only the right to sign taken back, a function
 * never given -- rejects 'denied' and leaves the handle open; 'denied' is
 * uniform, so the page cannot tell which of these it was.
 */
export interface IdentityHandle extends Handle {
  /** e.g. 'nostr'. */
  readonly kind: string
  /** The Account's Nostr key for this origin, the one `window.nostr.getPublicKey()` answers: the same key on every site given the shared one, and another on a site the person gave a key of its own. */
  publicKey(): Promise<Uint8Array>
  /** Structured, with NIP-01's `created_at`, `kind`, `tags` and `content` and no other field; the Account serialises it, computes the id and signs, and the person confirms. Answers the event with `id`, `pubkey` and `sig`. */
  signEvent(event: object): Promise<object>
}

/**
 * An open isolated context -- capability-api.ts's `OrivonWeb.openContext`,
 * ADR-0019. `closed` rejects 'revoked' if the `web.context` grant is
 * withdrawn, rejects 'timeout' if a timed-out `evaluate` closed it, rejects
 * 'reset' if the context's own renderer dies on its own (a crash or an OOM
 * kill -- the platform notices this at once, not only once the context has
 * sat idle), and resolves on `close()` or when the platform closes an idle
 * context (`LIMITS.webContextIdleMs`); every way, the partition is cleared.
 */
export interface WebContext extends Handle {
  /** The origin the document runs at, exactly as opened. */
  readonly origin: string
  /**
   * Runs `script` as a classic script in the context's document and resolves
   * with its completion value, awaited if it is a promise. The value must be
   * JSON-compatible -- null, boolean, finite number, string, and arrays or
   * plain objects of those -- or the call rejects 'invalid'; a completion
   * value of `undefined` resolves `null`. A throw inside the script rejects
   * 'invalid' carrying the thrown message.
   *
   * Rejects 'timeout' after `options.timeoutMs`, or after
   * `LIMITS.webContextEvaluateMs` when that is omitted or larger (the
   * platform's deadline is a ceiling a caller can shorten, never extend),
   * AND CLOSES THE CONTEXT: a running script cannot be interrupted any other
   * way, and a context left running it would answer nothing else. A
   * `timeoutMs` that is not a positive integer rejects 'invalid' without
   * running anything. 'limit' if the script exceeds
   * `LIMITS.webContextScriptBytes`, the serialised result exceeds
   * `LIMITS.webContextResultBytes`, or another `evaluate` on this context is
   * still running; 'closed' after close, or if the context's own renderer
   * already died on its own (`closed`'s own 'reset' doc above -- a *later*
   * `evaluate` sees the ordinary post-close 'closed', matching every other
   * handle); 'revoked' if the grant is withdrawn meanwhile.
   *
   * A pending `evaluate` ALWAYS SETTLES WHEN ITS CONTEXT CLOSES, however it
   * closes: 'closed' for `close()`, 'revoked' for a withdrawn grant or an
   * ended session, the renderer's own failure code if it died. A caller
   * never needs a timer of its own to learn that the context went away.
   */
  evaluate(script: string, options?: { readonly timeoutMs?: number }): Promise<unknown>
}
