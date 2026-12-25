// The broker's own vocabulary -- pure type and interface declarations with no
// runtime behaviour, split out of ./index.ts so that file could stay under
// the 500-line guideline (docs/development/code-guidelines.md Rule 2). See
// ./index.ts's header for what createBroker actually does, why its
// dependency shape is fixed, and what `Broker` is for. No state lives here.

import type { DnsResolveOptions } from './dns/options.js'
import type { LedgerStorage, PersistedApp } from './grants/ledger-storage.js'
import type { DestroyResource, FailableTcpServer, FailableTcpSocket, FailableUdpSocket, SocketUsage } from './handles/handle-contracts.js'
import type { PortRange } from './policy/bind.js'
import type { Resolver } from './policy/connect.js'
import type { CallWay, RouteBrokerOptions } from './route/provider.js'
import type { BrokerFs, BrokerFsMethods, PickPath } from './fs-contracts.js'
import type { BrokerWebMethods, WebContextHost } from './web-context-contracts.js'
import type { BrokerEmbedMethods } from './embed-contracts.js'
import type { BrokerSecretsMethods, Keychain } from './secrets-contracts.js'
import type { PickedPath } from './grants/picked-path-ledger.js'
import type { DialSecure, FailableSecureTcpSocket } from './secure-dial-contracts.js'
import type { Listen } from './listen-contracts.js'
import type { InterfaceTable } from './policy/local-addresses.js'
import type { FailableSecureTcpServer, ListenSecure, TlsListenerReport } from './secure-listen-contracts.js'
import type {
  BindScope, IpFamily,
  CapabilityKind,
  ConnectOptions,
  Datagram,
  Grant,
  GrantId,
  Handle,
  LookupAddress,
  DnsRecord,
  ResolveOptions,
  Manifest,
  OrivonErrorCode,
  Pattern,
  SecureConnectOptions,
  SecureListenOptions,
  TcpSocket
} from '../contracts/index.js'

// RawFileStat, OpenedFile, BrokerFs itself and the picker's PickPath live in
// ./fs-contracts.js (split out under Rule 2's 500 lines) -- re-exported so no
// existing `from '../broker-contracts.js'` import site needs to change.
export type { BrokerFs, BrokerFsMethods, BrokerFsSync, BrokerFsSyncMethods, FileTimes, OpenedFile, PickPath, PickPathResult, RawDirEntry, RawFileStat } from './fs-contracts.js'
export type { BrokerWebMethods, WebContextHost } from './web-context-contracts.js'
export type { BrokerEmbedMethods } from './embed-contracts.js'
export type { BrokerSecretsMethods, Keychain } from './secrets-contracts.js'
export type { PickedPath } from './grants/picked-path-ledger.js'
import type { BoundMulticast } from './multicast-contracts.js'
export type { BoundMulticast }

/**
 * What `orivon.net.connect` needs from a live TCP connection, minus the
 * handle-table bookkeeping (`id`/`closed`/`close()`) that `createBroker`
 * supplies once the connection is registered.
 *
 * Built from `Omit<TcpSocket, keyof Handle>` rather than redeclaring
 * readable/writable/remoteAddress/... a second time -- one definition of what
 * a connected socket looks like (docs/development/code-guidelines.md Rule 3),
 * the same argument policy/paths.ts and policy/canonical-path.ts make for
 * sharing the Windows-device-name table instead of each keeping a copy.
 */
export interface DialedSocket extends Omit<TcpSocket, keyof Handle> {
  /** Matches HandleTable's DestroyResource exactly -- `acquire()` below uses it directly as the handle's destroy callback. */
  readonly destroy: DestroyResource
}

/**
 * Opens a TCP connection to one of `addresses` -- every element already
 * validated by `checkConnect` (policy/connect.ts's header: resolve once,
 * check every answer, dial the literal that was checked, never the hostname
 * again). More than one address is handed over on purpose: Node 24 defaults
 * `autoSelectFamily: true`, and narrowing to a single address here would
 * quietly undo that. `dial` owns the happy-eyeballs / fallback strategy
 * across them, not this file.
 *
 * `signal` fires the instant the grant authorising this connection is
 * revoked while the dial is still in flight. A `dial` that ignores it leaves
 * a socket connecting for a capability the app no longer holds -- see
 * `HandleTable.run`'s own note, in ./handles/handles.ts, to whoever writes this path.
 */
export type Dial = (addresses: readonly string[], port: number, signal: AbortSignal, localPort?: number) => Promise<DialedSocket>

// `DialSecure` and the rest of connectSecure's vocabulary live in
// ./secure-dial-contracts.js, re-exported here like ./fs-contracts.js's.
export type { DialedSecureSocket, DialSecure, FailableSecureTcpSocket, SecureDialOptions, SecureDialTarget } from './secure-dial-contracts.js'

/**
 * One outbound datagram's fate.
 *
 * NEVER A REJECTION, and that is the point of it being a value. A caller's
 * only way to report a rejected send is to error the app's
 * `WritableStream<Datagram>`, which errors it PERMANENTLY -- and a denied
 * destination is ordinary traffic for a P2P app, so the first DHT peer outside
 * the granted patterns would tear down a working swarm
 * (docs/open-questions.md A87). The send is absorbed, the datagram is
 * discarded, and the caller counts it.
 */
export type SendOutcome =
  | { readonly sent: true }
  | { readonly sent: false, readonly code: OrivonErrorCode, readonly platformCode?: string }

/**
 * What `orivon.net.udpBind` needs from a bound UDP socket, minus the handle
 * bookkeeping (`id`/`closed`/`close()`) `createBroker` supplies.
 *
 * NOT `Omit<UdpSocket, keyof Handle>`, unlike DialedSocket above, and the
 * difference is deliberate rather than an oversight: the contract's
 * `writable: WritableStream<Datagram>` CANNOT express the specified behaviour
 * on this side of the boundary, because a WritableStream sink reports a single
 * failed write only by rejecting, and that errors the stream. `send` returning
 * a SendOutcome is what lets a refusal be counted instead. The app still gets
 * a real `WritableStream<Datagram>`; it is built in the main world over the
 * port (src/preload/), the same way its TCP counterpart is.
 */
export interface BoundUdpSocket {
  readonly readable: ReadableStream<Datagram>
  readonly send: (datagram: Datagram) => Promise<SendOutcome>
  readonly localAddress: string
  /** Resolved BEFORE this object exists -- handle-contracts.md SSUdpSocket. */
  readonly localPort: number
  /** Live, not a snapshot: implementations expose it as a getter. */
  readonly droppedInbound: number
  readonly destroy: DestroyResource
  /** Absent on a socket that cannot take part in multicast, as one of Orivon's own tunnels cannot. */
  readonly multicast?: BoundMulticast
}

/**
 * Binds a UDP socket to a free port inside `ranges` -- every range already
 * returned by `checkBind` (policy/bind.ts), which is what makes "an ephemeral
 * port still lands inside what the user approved" structural rather than
 * remembered. An implementation MUST NOT bind outside them, and MUST fail with
 * 'limit' rather than widening when every port in them is taken.
 *
 * `scope` is the interface: `'local'` binds loopback only, `'network'` every
 * interface (ADR-0034). `family` is `IpFamily`, `'ipv4'` when omitted.
 * `localAddress` reports what was actually bound. `reuseAddress` shares the
 * port with sockets that allow it, and only the broker's own check decides
 * which port may be shared.
 *
 * `signal` fires the instant the grant authorising this bind is revoked while
 * the bind is still in flight, exactly as `Dial`'s does.
 */
/** `ownsIpv4` answers the scope at which the binding origin itself holds a port on IPv4; a bind of an IPv6 address takes a port anyone else holds on 127.0.0.1 as taken. */
export type Bind = (ranges: readonly PortRange[], signal: AbortSignal, scope: BindScope, family?: IpFamily, ownsIpv4?: (port: number) => BindScope | undefined, address?: string, reuseAddress?: boolean) => Promise<BoundUdpSocket>

// `ListenedServer` and `Listen` live in ./listen-contracts.js, re-exported like ./fs-contracts.js's.
export type { Listen, ListenedServer } from './listen-contracts.js'
export type {
  AcceptedSecureDialed, FailableSecureTcpServer, ListenedSecureServer, ListenSecure, SecureListenTls, TlsListenerReport, TlsServerFacts
} from './secure-listen-contracts.js'

/**
 * T20: true when a proxy applies to `url`, so a net capability must refuse
 * rather than go around it with Node's own sockets. Never rejects: an
 * implementation that cannot tell answers true (./transport/proxy-probe.ts).
 */
export type ProxyProbe = (url: string) => Promise<boolean>

export interface CreateBrokerOptions extends RouteBrokerOptions {
  readonly dial: Dial
  readonly dialSecure: DialSecure
  readonly bind: Bind
  readonly listen: Listen
  /** `orivon.net.listenSecure`'s real TLS listener (ADR-0120) -- ../adapters/tls-listen-adapter.ts's `listenSecureTcp`. */
  readonly listenSecure: ListenSecure
  readonly resolve: Resolver
  readonly proxyConfigured: ProxyProbe
  /** True for a loopback port Orivon listens on (verifier, local node, route front): `connect` refuses this machine there whatever the grant says. Read per call. */
  readonly ownLoopbackPort?: (port: number) => boolean
  /** This computer's network cards as `os.networkInterfaces` lists them, read per call; absent, `net.localAddresses` answers none. */
  readonly interfaces?: () => InterfaceTable
  /** Whether a tab with a tunnel choice shows or is loading `origin`, which `routeFor` does not say. Omitted, none does. */
  readonly tunnelledByTab?: (origin: string) => boolean
  /** `orivon.net.lookup`'s real DNS call (d-0030) -- ../adapters/node-adapters.ts's `resolveLookup`. */
  readonly resolveLookup: (hostname: string) => Promise<readonly LookupAddress[]>
  /** How `orivon.net.resolve` asks DNS; absent, it is refused (./dns/options.ts). */
  readonly dns?: DnsResolveOptions
  /** Clock, read once per grant -- `Grant.grantedAt`. Injected so a test can freeze it. */
  readonly now: () => number
  readonly fs: BrokerFs
  readonly keychain: Keychain
  /** `orivon.fs.userSelected`'s real OS picker (see `PickPath`'s own doc). */
  readonly pickPath: PickPath
  /**
   * Where `GrantLedger`'s version floor survives a restart (A57,
   * `docs/open-questions.md`). Optional so every existing caller of this
   * function -- every test in this codebase constructs `createBroker`
   * with no persistence in mind -- keeps working unchanged: omitting it is
   * exactly today's in-memory-only behaviour, not a degraded mode.
   */
  readonly ledgerStorage?: LedgerStorage
  readonly webContextHost?: WebContextHost
  /** The picker guard's real inputs beyond `fs.dataRoot()`: every other profile directory, and where private sessions live and how to recognise one by name. Both called fresh per pick, not once at broker creation, so one created after startup is covered like an existing one (./transport/picker-guard-wiring.ts). */
  readonly additionalProtectedRoots?: () => readonly string[]
  readonly privateSessionGuard?: () => { readonly tempDir: string, readonly isPrivateDirName: (name: string) => boolean }
  /** Tells the person why their pick was refused, injected like `webContextHost` so the picker guard never imports `electron` itself. Omitted, the refusal stays silent to the person; the app-facing outcome (a plain cancellation, never a distinguishable error) is identical either way. */
  readonly notifyPickRefused?: (info: { readonly origin: string, readonly appName: string | undefined, readonly reason: string }) => void
}

/**
 * The broker's own surface, distinct from `Orivon` (src/contracts/
 * capability-api.ts). `Orivon` is origin-IMPLICIT -- it is constructed once
 * per renderer by the (not-yet-built) IPC layer, which already knows which
 * app is asking. A single broker instance serves every origin at once, so
 * every method here takes `origin` explicitly; the IPC layer's job is to
 * derive it from `event.senderFrame` (T3) and never trust one in a payload.
 *
 * `registerApp`, `grant` and `revoke` have no `orivon.*` counterpart at all --
 * they are the seams the app loader and the permission-prompt UI (both later
 * build steps) call. An app can reach `app`/`net`/`fs`; it can never reach
 * these three, because nothing wires `orivon.*` to them.
 */
export interface Broker {
  readonly app: {
    manifest(origin: string): Promise<Manifest>
    /** What was ACTUALLY granted -- read from the ledger, never the manifest. */
    grants(origin: string): Promise<readonly Grant[]>
    /**
     * SYNCHRONOUS -- see `../index.ts`'s own doc on `isRegisteredSync` for
     * why this one method on this interface is not async: an in-process
     * main-process caller (tab construction) needs an answer before
     * `WebContentsView` exists, with no IPC round trip to await. Never
     * throws; an unparseable `origin` is simply "not registered".
     */
    isRegisteredSync(origin: string): boolean
    /**
     * Does `origin` hold at least one live grant? SYNCHRONOUS for the same
     * reason `isRegisteredSync` is, and used for the same kind of decision
     * that cannot wait: which Electron session a tab is built in.
     *
     * Apart from `isRegisteredSync`: grants restored from disk exist before anything registers a manifest (A158).
     */
    hasGrantsSync(origin: string): boolean
    /**
     * Is `capability` granted to `origin` now? SYNCHRONOUS, for a decision that can never wait for a person: the
     * permission check handler answers a page's `permissions.query` and Chromium's speculative checks from it.
     * Reads the ledger, never the manifest, so a declared kind nobody granted is false. Never throws.
     */
    heldSync(origin: string, capability: CapabilityKind): boolean
    /** Does `origin`'s manifest declare `capability`, or does it hold it? Such a kind is the grant's to decide; any other is decided as for a website (ADR-0133). Synchronous and never throws. */
    declaresSync(origin: string, capability: CapabilityKind): boolean
    /** The patterns `capability` is granted over to `origin` now, or undefined when it is not granted. Synchronous and never throws, like `heldSync`. */
    grantedPatternsSync(origin: string, capability: CapabilityKind): readonly Pattern[] | undefined
    /** Every origin the broker has an app loaded for this session. Synchronous
     * for the same reason `isRegisteredSync` is: it reads the in-memory ledger
     * and cannot fail. */
    registeredOriginsSync(): readonly string[]
    /**
     * The settings permissions list for apps NOT loaded this session, read off
     * disk. DISPLAY ONLY -- nothing here is a live grant, and no capability
     * call can be served from it (docs/open-questions.md A137). The app name
     * arrives as a plain string rather than a manifest, so there is nothing a
     * caller could mistake for an authority declaration.
     */
    persistedAppsSync(): readonly PersistedApp[]
    /**
     * A158's early-hydration seam: makes `origin`'s persisted grants live
     * BEFORE `registerApp` runs for it this session, so a restored app's
     * first document and first capability call see its real grants. Also
     * registers `manifest` as this origin's manifest until `registerApp`
     * supplies a fresh one, without raising the version floor;
     * `isRegisteredSync`, `registeredOriginsSync` and `manifest()` answer
     * from it meanwhile.
     *
     * `manifest` MUST already be proven a leaf of a hash-pinned bundle
     * (`src/loader/serve/serve.ts`'s `resolveVerifiedBundle` or `resolveBundleAtStart`), NEVER a manifest
     * merely read off disk: that is what separates this from the unverified
     * disk hydration A137 rejected. `GrantLedger.hydrateFromPinnedManifest`'s
     * own doc has the full reasoning, and what happens once `registerApp`
     * arrives with the fresh manifest.
     */
    hydrateFromPinnedManifest(origin: string, manifest: Manifest): Promise<void>
    /** Every `orivon.fs.userSelected` pick this origin holds, for a LOADED app: the live counterpart to `grants` above (D-0007). `revokeUserSelectedPath` below withdraws one. */
    pickedPaths(origin: string): Promise<readonly PickedPath[]>
    /** A200: `GrantLedger.socketAllowance`, exposed read-only -- same category as `hasGrantsSync` above, never throws. Full reasoning: `src/loader/README.md` Design notes. */
    socketAllowanceSync(origin: string): number
    /** What `origin` holds now against what it may hold, for `orivon://report`: open sockets, calls in flight, and the socket allowance. Allocates nothing and never throws. */
    socketUsageSync(origin: string): SocketUsage
    /** Whether a system proxy applies to a direct dial of `host`:`port` by `origin`'s app (T20); false for a routed app, or a page whose `way` is routed. The loader dials with Node, which never sees the proxy, so it asks. Never throws. */
    reachBypassesProxy(origin: string, host: string, port: number, way?: CallWay): Promise<boolean>
    /** `CreateBrokerOptions.ownLoopbackPort`, for the loader's reach path, which dials for itself. */
    ownsLoopbackPort(port: number): boolean
    /** The TLS listeners `origin` holds now, for `orivon://report`: port, scope, certificate subject and expiry, handshakes failed and the last error code, never key material (security-model.md T11d). Allocates nothing and never throws. */
    tlsListenersSync(origin: string): readonly TlsListenerReport[]
  }
  /** `way`, on each: how the calling page leaves (`RouteFor`), kept by what it opens for its life; absent for a call no page made. */
  readonly net: {
    /** Returns a `FailableTcpSocket` -- a `TcpSocket` plus one broker-internal escape hatch, see handle-contracts.ts. */
    connect(origin: string, opts: ConnectOptions, way?: CallWay): Promise<FailableTcpSocket>
    /**
     * TLS terminated on the trusted side (ADR-0017) -- checked against
     * `https.connect`, a SEPARATE grant from `tcp.connect` above, matched by
     * the hostname itself, plus the resolved addresses whenever the app's
     * options stop the certificate binding that name (../net-connect-
     * secure.ts). Returns `connect`'s socket shape plus the handshake facts.
     */
    connectSecure(origin: string, opts: SecureConnectOptions, way?: CallWay): Promise<FailableSecureTcpSocket>
    /**
     * `port: 0` means "any free port", and it still binds only inside the
     * authorising grant's ranges (policy/bind.ts, docs/open-questions.md A88).
     *
     * `scope` (ADR-0034), omitted meaning `'local'`, is checked against
     * `udp.bind.local` or `udp.bind.network`, and picks the interface bound:
     * `'local'` is authorised by either grant and binds loopback only,
     * `'network'` needs the `.network` grant and binds every interface. Any
     * other value is 'invalid'.
     *
     * The returned socket's `send` is ALREADY AUTHORISED PER DATAGRAM against
     * this origin's live `udp.send` grant -- the caller cannot reach an
     * unchecked send path, because there is not one. Re-read live rather than
     * captured at bind, so a revoke stops the next datagram rather than the
     * next bind (the lesson A70 recorded for `net.close`).
     */
    udpBind(origin: string, opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string, reuseAddress?: boolean }, way?: CallWay): Promise<FailableUdpSocket>
    /**
     * Opens a TCP listening socket on `port`, with `udpBind`'s `scope` rule
     * over `tcp.listen.local` and `tcp.listen.network` (ADR-0034). `port: 0`
     * asks the OS to pick, same rule as `udpBind`'s (A88).
     *
     * Returns a `FailableTcpServer` -- a `TcpServer` plus the broker-internal
     * escape hatch every handle type gets, see handle-contracts.ts. Each
     * connection its `connections` stream yields is itself a
     * `FailableTcpSocket`, a DERIVED handle inheriting this server's grant
     * (handle-contracts.md's "Revocation" section): closing or revoking the
     * server tears down every socket it produced that is still open.
     */
    listen(origin: string, opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string }, way?: CallWay): Promise<FailableTcpServer>
    /**
     * `listen` serving TLS (ADR-0120): the same grant, scope rule and refusals, the handshake run here on the trusted
     * side with the app's own certificate (`opts`, already shape-checked at the IPC boundary), and every connection delivered only once its
     * handshake has completed, carrying what it established. Credentials the runtime cannot load reject `'invalid'`.
     */
    listenSecure(origin: string, opts: SecureListenOptions, way?: CallWay): Promise<FailableSecureTcpServer>
    /** `orivon.net.lookup` (d-0030) -- bounded by the origin's tcp.connect/https.connect/udp.send grants; see capability-api.ts's own OrivonNet.lookup doc for the full spec. */
    lookup(origin: string, opts: { hostname: string }, way?: CallWay): Promise<readonly LookupAddress[]>
    /** `orivon.net.resolve` -- ./capabilities/net-resolve.ts; capability-api.ts's OrivonNet.resolve is the spec. */
    resolve(origin: string, opts: ResolveOptions, way?: CallWay): Promise<readonly DnsRecord[]>
    /** `orivon.net.localAddresses`: needs a `tcp.listen.network` or `udp.bind.network` grant; see capability-api.ts. */
    localAddresses(origin: string, way?: CallWay): Promise<readonly LookupAddress[]>
  }
  /** `BrokerFsMethods` -- ./fs-contracts.js, alongside the types it is built from. */
  readonly fs: BrokerFsMethods
  /**
   * The APP KEYS half of capability-api.ts's "Two kinds of identity" --
   * per-origin, silent, checked against a live `id` grant whose `patterns`
   * are the curves that grant actually names (manifest.ts's
   * `IdCapability.curves`). NOT `requestIdentity` (the NAMED IDENTITIES
   * half): that one needs the connect-prompt UI, which does not exist yet,
   * and has no `Broker` entry point here for the same reason
   * `preload/README.md` gives for leaving a method off `window.orivon`
   * entirely rather than wiring one that can only ever fail.
   */
  readonly id: {
    /** Silent, no prompt -- checked against the `id` grant only. 'invalid' for an unrecognised curve, 'internal' for a recognised one this policy layer cannot serve yet (capabilities/id.ts, policy/derive-p256.ts). */
    publicKey(origin: string, opts: { curve: string }): Promise<Uint8Array>
    /** Same per-origin key `publicKey` returns for this `curve`. Same error shape as `publicKey`. */
    sign(origin: string, opts: { curve: string, payload: Uint8Array }): Promise<Uint8Array>
  }
  /** `BrokerWebMethods` -- ./web-context-contracts.js, alongside `WebContextHost`. */
  readonly web: BrokerWebMethods
  /** `BrokerEmbedMethods` -- ./embed-contracts.js. ADR-0039: what the shell's embed host asks, and `orivon.web.setEmbedScript`'s broker half. */
  readonly embed: BrokerEmbedMethods
  /** `BrokerSecretsMethods` -- ./secrets-contracts.js, alongside `Keychain`. ADR-0033. */
  readonly secrets: BrokerSecretsMethods
  /** ADR-0058, `orivon.trust`'s broker half: only the grant check. The lookup runs in `src/main/`, which the broker never imports. */
  readonly trust: { requireScoreGrant(origin: string): void }
  /**
   * Registers -- or replaces -- an origin's manifest. Called once per app
   * session, before any capability call for that origin. Existing grants are
   * left untouched (GrantLedger, below).
   *
   * `async` for the same reason `grant` is: `canonical()` throws
   * synchronously on a malformed origin, and every other Broker method
   * already rejects rather than throwing. A caller wrapping the whole
   * surface in one uniform `.catch()` must not have to special-case this one.
   *
   * REJECTS ONLY ON A BROKER FAULT, never on anything the app did. The
   * version floor is raised in memory before this can reject, so a rejection
   * means the raise was not written to disk -- not that the registration was
   * refused (`GrantLedger.registerApp`).
   */
  registerApp(origin: string, manifest: Manifest): Promise<void>
  /**
   * Takes an app away as if the broker had never been asked: every grant revoked (and its handles closed), the
   * registration and the version floor deleted, in memory and on disk. Rejects, leaving the registration, when a grant could not be revoked.
   */
  forgetOrigin(origin: string): Promise<void>
  /**
   * T19's version floor: the highest version `registerApp` has ever recorded
   * for this origin, `'0.0.0'` for one never registered. The app loader's
   * seam, same category as `registerApp`/`grant`/`revoke` -- no `orivon.*`
   * counterpart, an app can never read its own floor.
   */
  versionFloorFor(origin: string): Promise<string>
  /**
   * d-0017 (owner decision): the SPECIFIC below-floor version this origin's
   * rollback was last acknowledged for, or `undefined` if never
   * acknowledged (or if the persisted record was corrupt --
   * `LedgerStorage.readAcknowledgedRollbackVersion`'s own doc explains why
   * that collapse is the only safe one). NOT a boolean: a flag would let
   * accepting one real rollback silently cover any other below-floor
   * version the same origin later serves -- see `GrantLedger`'s own doc for
   * the finding that drove this. The caller compares this against whatever
   * below-floor version is being offered and prompts fresh on anything but
   * an exact match. Same category as `versionFloorFor`: the app loader's
   * seam, no `orivon.*` counterpart.
   */
  rollbackAcknowledgedVersionFor(origin: string): Promise<string | undefined>
  /**
   * Records that `origin`'s rollback to `version` has been acknowledged
   * (d-0017) -- meant to be called once, at the point a future UI
   * determines the user actually chose to accept that specific below-floor
   * version. This broker never calls it on its own initiative, the same
   * way it never grants a capability on its own initiative.
   */
  acknowledgeRollback(origin: string, version: string): Promise<void>
  /**
   * The capability set `origin`'s install-consent dialog was most recently
   * DECLINED for (A145), or undefined -- never declined, or a later visit
   * accepted and cleared it (`clearDeclinedConsent` below). ADVISORY ONLY:
   * consulted before showing that dialog again, never by anything that
   * grants a capability -- see `src/broker/grants/declined-consent.ts`.
   * Same category as `versionFloorFor`: no `orivon.*` counterpart, an app
   * can never read it.
   */
  declinedCapabilitiesFor(origin: string): Promise<readonly CapabilityKind[] | undefined>
  /**
   * Remembers that `origin`'s install-consent dialog was just declined for
   * exactly `capabilities` -- `requestInstallConsent`'s own decline branch
   * is the only caller. Never rejects on a failed persist: this value can
   * never become or imply a grant, so the worst a lost write costs is one
   * avoidable re-prompt next restart, never a security regression.
   */
  recordDeclinedConsent(origin: string, capabilities: readonly CapabilityKind[]): Promise<void>
  /**
   * Clears whatever declined-consent record `origin` holds -- called once a
   * later visit's dialog is ACCEPTED, so an old "no" cannot outlive a "yes"
   * for the same-or-narrower question. Same never-rejects contract as
   * `recordDeclinedConsent`.
   */
  clearDeclinedConsent(origin: string): Promise<void>
  /**
   * Records a capability the user actually granted. The broker never grants
   * on its own initiative; this is the permission-prompt UI's seam, never an
   * app's. Replaces any earlier grant of the same capability kind, under a
   * freshly minted GrantId (open-questions.md A21 -- `HandleTable.grantIssued`
   * is called either way, so a future GrantId-reuse decision costs nothing
   * here).
   *
   * A replaced grant is revoked in the handle table SYNCHRONOUSLY inside this
   * call, before it returns -- not lazily, not on the next operation. Without
   * that, a capability the user just replaced stays live, permanently
   * unrevocable (nothing keeps its old GrantId once app.grants() drops it),
   * and invisible to every future caller. `async` here is that revoke, not a
   * cosmetic change -- see GrantLedger.grant's own doc.
   */
  grant(origin: string, capability: CapabilityKind, patterns: readonly Pattern[]): Promise<Grant>
  /**
   * Withdraws one grant. Delegates the cascade to the handle table --
   * (handle-contracts.md's "Revocation" section) -- rather than reimplementing it: every
   * handle the grant authorised closes at once, abruptly, and every promise
   * the app is awaiting on one of them rejects with 'revoked'.
   */
  revoke(origin: string, grantId: GrantId): Promise<void>
  /**
   * Revokes one capability from an app that may not be loaded, addressed by
   * `(origin, capability)` because a not-yet-loaded app has no live GrantId.
   * Resolves to whether anything was actually removed. See
   * `GrantLedger.revokePersisted`.
   */
  revokePersisted(origin: string, capability: CapabilityKind): Promise<boolean>
  /**
   * Withdraws one `orivon.fs.userSelected` pick, by the id `app.pickedPaths`
   * (or the settings list, reading a persisted-but-not-loaded app) named --
   * `revokePersisted`'s own picked-path counterpart, and NOT the same
   * mechanism: a pick holds no GrantId (`fs`'s own revoke cannot reach it,
   * handle-contracts.md's "FileHandle" exception), so this addresses the
   * handle table's `byPickedPath` index directly
   * (`HandleTable.revokeUserSelected`) rather than going through `revoke`.
   * WITHOUT THIS CASCADE THE REVOKE BUTTON LIES, the same principle
   * `revokePersisted`'s own comment states -- see ../index.ts's
   * implementation. Resolves to whether anything was actually removed.
   */
  revokeUserSelectedPath(origin: string, pickId: string): Promise<boolean>
  /**
   * Fires after `grant`/`revoke`/`revokePersisted`/`revokeUserSelectedPath`
   * change what `origin` holds -- the one place a live view of grants (the
   * Settings Apps list) listens, rather than each caller of those four
   * pushing its own event. Returns the unsubscribe.
   */
  onGrantsChanged(listener: (origin: string) => void): () => void
  /**
   * Session teardown, not revocation (handle-contracts.md): closes every
   * live handle of `origin` gracefully, `fs.userSelected` ones included.
   * Idempotent; an origin with no handles is the common case.
   */
  dropOrigin(origin: string): Promise<void>
  /** Closes every socket opened on a route its call would no longer take (`CreateBrokerOptions.routeFor`). Grants stand. */
  dropRerouted(): Promise<void>
}
