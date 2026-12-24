// Transcribed from docs/architecture/handle-contracts.md's "Limits" section.
//
// This is the one file in src/contracts/ that emits runtime code -- a frozen
// object literal. It still references no module, so the purity guard is
// satisfied. Values live here rather than in the broker so that the shim, the
// renderer and any future engine agree on them without a round trip.

/**
 * Per-origin resource limits (security-model.md T11/T11b). Defaults chosen
 * against spike gate 4's measured numbers -- 100 concurrent sockets exercised
 * cleanly -- with headroom.
 *
 * Exceeding any of these yields an OrivonError with code 'limit'. Past
 * `inFlightOperations` an operation first waits a bounded time for a slot (a
 * file call is held back before that, see below);
 * nothing here ever queues without a bound, because an unbounded queue on
 * the broker's UI thread is precisely how one misbehaving origin freezes
 * every tab (T11b).
 *
 * How often an origin may call a file has no value here, and no rate: a call that names a file (`fs.*` without a
 * dialog, and `DirectoryHandle`'s) or works on an open file handle is answered as fast as the browser can serve it, and
 * is never refused 'limit' for being too many or too soon. Only a few run at once; the rest wait in the page, in order,
 * and a call's time limit starts when it is sent. The browser also bounds what waits on its side by the bytes it holds,
 * not by number, so only a page holding hundreds of megabytes of waiting calls is refused; one that waits there past its
 * time rejects 'timeout'. A synchronous call blocks its own page and takes no turn. Every other call keeps its rate and
 * is refused 'limit' past it, or, on an open socket, answered late first. An app has nothing to detect: handle 'limit'
 * and 'timeout' as before.
 */
export const LIMITS = {
  /**
   * The PLATFORM CEILING on TcpSocket + UdpSocket + accepted connections,
   * combined, per origin. An app declares its own need below this
   * (`manifest.js`'s `NetCapability.concurrentSockets`); the broker enforces
   * whichever of the two is lower, so no declaration can raise this number.
   */
  concurrentSockets: 512,
  /**
   * What an origin gets when its manifest declares no
   * `net.concurrentSockets` (owner decision, 2026-09-06).
   *
   * Modest ON PURPOSE, and this is the whole mechanism: an ordinary app never
   * reaches 64 open sockets, so the default costs it nothing, while anything
   * that genuinely needs the ceiling must declare a number -- which is then a
   * number the person granting the capability actually saw. A silent 512 for
   * every app would put the largest resource commitment in the system behind
   * no statement by anyone.
   */
  defaultConcurrentSockets: 64,
  /**
   * Every open file holds one of the system's file descriptors in the browser's own process, so all origins share
   * what the system gives. Once that is used up, an origin already holding this many FileHandles is refused
   * 'limit', while one holding fewer is not. How many one origin may hold is
   * `undeclaredResources.openFiles`, or what its `resources` grant says.
   */
  guaranteedFileHandles: 64,
  /**
   * The latest date `OrivonFs.utimes` takes, in milliseconds since 1970 (7 February 2106): the last one that `stat`
   * reads back as it was set on every supported system. Windows answers a later one wrapped round.
   */
  maxFileTimeMs: 4_294_967_295_000,
  /**
   * Folders one origin may have watched at once (`DirectoryHandle.watch`). On Linux every folder under a `recursive`
   * watch counts, since the system keeps a watch for each and every program of the person shares one supply of them;
   * elsewhere such a watch is one.
   * PROVISIONAL: AI-chosen, awaiting owner confirmation -- `docs/decisions/decision-log.md`.
   */
  watchedFolders: 4096,
  /**
   * At most this many of one origin's operations run at once. Past it an
   * operation waits for a slot in a per-origin FIFO bounded in length
   * (another `inFlightOperations`) and in time (10 s), then rejects 'limit'.
   * Never an unbounded queue (T11b).
   */
  inFlightOperations: 256,
  /**
   * Per-socket read credit window, in bytes. The broker sends at most this
   * many bytes ahead of what the renderer has acknowledged consuming, then
   * stops reading the underlying OS socket. See ./ipc.js.
   */
  readWindowBytes: 1024 * 1024,
  /**
   * Per-socket WRITE credit window, in bytes -- the write direction's
   * mirror of readWindowBytes, needed because MessagePortMain has no
   * flow-control API of its own (open-questions.md A37): the broker
   * refuses ('limit') rather than buffers once a socket has this many
   * bytes outstanding -- sent by the renderer, not yet accepted into the
   * OS socket's send buffer. See ./ipc.js's WriteMessage/WriteAckMessage.
   *
   * Deliberately a quarter of readWindowBytes, not a symmetric 1 MiB. The
   * aggregate an origin can pin is (its socket allowance) * (readWindowBytes
   * + writeWindowBytes), so this number is a multiplier on every socket the
   * origin holds: at the default allowance of 64 that is ~80 MiB, and at the
   * 512 ceiling ~640 MiB. A symmetric window would raise both figures for no
   * stated need.
   *
   * This is also the hard ceiling on a SINGLE WriteMessage.chunk (owner
   * decision d-0021, see ./ipc.js's WriteMessage): a caller with a larger
   * buffer splits it into pieces this size or smaller before posting, and
   * an oversized chunk is a protocol error the broker may reject outright
   * rather than split, truncate, or buffer itself.
   */
  writeWindowBytes: 256 * 1024,
  /**
   * Inbound datagrams a UDP socket may hold unacknowledged, as a COUNT. One of
   * two bounds on the same window -- see ./ipc.js's DatagramCreditMessage for
   * why neither a count nor a byte bound is sufficient alone.
   *
   * Exhausting it DISCARDS further datagrams rather than pausing the OS socket,
   * which is the opposite of what readWindowBytes does and is deliberate:
   * handle-contracts.md SSUdpSocket makes loss the specified behaviour, because
   * UDP has none of TCP's delivery guarantee to preserve and buffering to avoid
   * a drop is how a loss-tolerant protocol becomes an unbounded memory path.
   *
   * Large enough that packets of an ordinary size (1.2 to 1.5 kB) meet the byte
   * bound below first: a smaller count drops them while the memory they may use
   * stands empty, and a protocol with a window of its own (WireGuard, QUIC)
   * takes each burst of drops for a congested network.
   */
  inboundDatagramWindow: 1024,
  /**
   * Bytes an inbound UDP socket may hold unacknowledged -- the second bound on
   * the same window, and the one that makes the count above safe to set for
   * real traffic rather than for the worst case.
   *
   * Deliberately the SAME number as readWindowBytes rather than a second
   * figure: a UDP socket and a TCP socket then pin the same ceiling, so the
   * per-origin memory arithmetic on `defaultConcurrentSockets` above holds
   * whichever kind an app opens, and there is one number to change rather than
   * two that can drift.
   */
  inboundDatagramWindowBytes: 1024 * 1024,
  /**
   * Outbound datagrams one socket may have posted-but-not-yet-accepted.
   *
   * The mirror of the inbound window, and a SEPARATE number rather than a
   * reuse of `inboundDatagramWindow`: it bounds a different resource (sends
   * the broker is holding on the app's behalf, not receives it is holding for
   * the app), and the two would be free to diverge. Reusing one constant for
   * both would couple them by accident and read as deliberate.
   *
   * Smaller than the inbound window, because the asymmetry is real: inbound
   * arrival is paced by the network and a burst is normal, while outbound is
   * paced by the app and a backlog this deep already means the app is
   * outrunning the OS. Exceeding it is a protocol violation by the renderer,
   * not backpressure -- see ./ipc.js's SendAckMessage.
   */
  outboundDatagramWindow: 64,
  /**
   * The largest single datagram, in bytes -- the maximum UDP payload over
   * IPv4 (65535 minus the 8-byte UDP and 20-byte IP headers).
   *
   * A ceiling, not a recommendation. Anything near it fragments at the IP
   * layer and is lost if any fragment is; real DHT and tracker traffic is
   * hundreds of bytes. It exists so an oversized send is a protocol error the
   * broker rejects outright rather than something it has to split -- and a
   * datagram cannot be split without ceasing to be the packet the app asked
   * to send.
   */
  maxDatagramBytes: 65507,
  /** Isolated contexts (ADR-0019) one origin may hold open at once. */
  webContexts: 2,
  /** The longest one `WebContext.evaluate` may run before it rejects 'timeout'; a caller may ask for less (`evaluate`'s `timeoutMs`), never more. */
  webContextEvaluateMs: 60_000,
  /** How long a context may sit with no `evaluate` before the platform closes it. */
  webContextIdleMs: 300_000,
  /** The largest script `WebContext.evaluate` accepts, in UTF-8 bytes. */
  webContextScriptBytes: 4 * 1024 * 1024,
  /** The largest result `WebContext.evaluate` returns, measured as JSON text. */
  webContextResultBytes: 1024 * 1024,
  /**
   * Pages one origin may show inside itself at once (ADR-0039), each a
   * `<webview>` element with a renderer process of its own. PROVISIONAL:
   * AI-chosen, awaiting owner confirmation -- `docs/decisions/decision-log.md`.
   * Sized for an app with a tab strip of its own; the shell's own tab ceiling
   * is only three times this.
   */
  embeds: 32,
  /** The largest script `orivon.web.setEmbedScript` accepts, in UTF-8 bytes. */
  embedScriptBytes: 4 * 1024 * 1024,
  /**
   * The longest address an `orivon-popup` or `orivon-download` event carries
   * (ADR-0047), in UTF-8 bytes; a longer one arrives as `''`. A shown page
   * chooses these addresses, so the bound is what keeps one from handing
   * the app an event of any size it likes. Sized to the longest address the
   * engine beneath this build carries, which leaves room for a small file
   * carried in a `data:` one. PROVISIONAL: AI-chosen, awaiting owner confirmation --
   * `docs/open-questions.md` A305.
   */
  embedEventUrlBytes: 2 * 1024 * 1024,
  /**
   * The largest plaintext `orivon.secrets.encrypt` accepts, in bytes
   * (ADR-0033). PROVISIONAL: AI-chosen, awaiting owner confirmation --
   * `docs/decisions/decision-log.md`. Sized for a wallet's seed material,
   * session tokens or a small keystore file, not a bulk store: an app
   * holding real bulk data wants `orivon.fs`, whose quota is declared and
   * shown at grant time, not a byte ceiling fixed for every app alike.
   */
  secretBytes: 64 * 1024,
  /** The most `capabilities.devices.hid` filters one manifest may declare (ADR-0068). */
  hidFilters: 16,
  /**
   * `orivon.fetch` reads of one origin that hold an open head or an open body
   * at once; past it a call rejects `'limit'`. A read counts from the call
   * until its body ends, errors or is cancelled (a read with no body, until
   * its head). PROVISIONAL: AI-chosen, awaiting owner confirmation. Sized above
   * what a page that lists a few dozen items fetches in parallel and well
   * below `inFlightOperations`; a run of real pages, which opens how many at
   * once, would settle it.
   */
  concurrentFetches: 16,
  /**
   * How long an `orivon.fetch` read waits for its head before it rejects
   * `'timeout'`, in milliseconds. It covers the 30 s the browser may hold a
   * name while it decides how to load it, and then a read through a verifier.
   * PROVISIONAL: AI-chosen, awaiting owner confirmation. Measuring a cold
   * light-client name against real networks would settle it.
   */
  fetchHeadMs: 90_000,
  /**
   * How long the body of an `orivon.fetch` read may send nothing before it
   * errors `'timeout'`, in milliseconds. A body that keeps sending never times
   * out, however large. PROVISIONAL: AI-chosen, awaiting owner confirmation,
   * and the number a routed read already waits on an idle connection; a run of
   * real streams (a long download behind a slow tunnel) would settle it.
   */
  fetchBodyIdleMs: 300_000,
  /**
   * The longest a client may take to finish the handshake on a `listenSecure`
   * listener before the broker resets the connection, so a client that never
   * finishes cannot hold a place (ADR-0120). PROVISIONAL: AI-chosen, awaiting
   * owner confirmation -- `docs/decisions/decision-log.md`.
   */
  secureHandshakeMs: 10_000,
  /**
   * The most files a worker pack (`orivon.bare`, `bare.ts`) may list in its `pack.json`. PROVISIONAL: AI-chosen,
   * awaiting owner confirmation. Sized for a worker's whole dependency closure with its add-ons, each a file.
   */
  barePackMaxFiles: 20_000,
  /** The most bytes a worker pack's files may hold in all. PROVISIONAL: AI-chosen, awaiting owner confirmation. */
  barePackMaxBytes: 512 * 1024 * 1024,
  /**
   * How long a stopping worker has between its IPC end closing and the broker killing its process tree, so a
   * database it holds can finish a write. PROVISIONAL: AI-chosen, awaiting owner confirmation.
   */
  bareStopGraceMs: 3000,
  /**
   * The most workers one origin may have running at once (`orivon.bare`, `bare.ts`); a start past it is refused
   * `unavailable`, naming the gate. PROVISIONAL: AI-chosen, awaiting owner confirmation.
   */
  bareWorkers: 8,
  /**
   * What any site may use without declaring `capabilities.resources`
   * (`manifest.js`'s `ResourcesCapability`): the files it holds open at once,
   * and, for each WebAssembly program a page starts together with everything
   * that program starts, the programs, threads and bytes of shared memory.
   * PROVISIONAL values.
   */
  undeclaredResources: Object.freeze({
    openFiles: 100_000,
    programs: 64,
    threads: 512,
    sharedMemoryBytes: 256 * 1024 * 1024
  } as const),

  /** Multicast and broadcast datagrams one app may send, sustained and in one burst (`UdpMulticast`, ./datagram.js). */
  discoveryDatagramsPerSecond: 50,
  discoveryDatagramBurst: 100,
  /** The largest multicast or broadcast datagram; the largest multicast DNS message (RFC 6762). */
  maxDiscoveryDatagramBytes: 9000,
  /** The highest hop limit for a multicast group a router may forward (the UPnP default for SSDP). */
  maxRoutedMulticastHops: 4,
  /** Group memberships one socket may hold (Linux's own default for a socket). */
  maxGroupsPerSocket: 20
} as const

export type Limits = typeof LIMITS
