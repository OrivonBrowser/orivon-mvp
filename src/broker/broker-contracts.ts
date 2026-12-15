// The broker's own vocabulary -- pure type and interface declarations with no
// runtime behaviour, split out of ./index.ts so that file could stay under
// the 500-line guideline (docs/development/code-guidelines.md Rule 2). See
// ./index.ts's header for what createBroker actually does, why its
// dependency shape is fixed, and what `Broker` is for. No state lives here.

import type { BrokerUseMethods } from './use-contracts.js'
import type { CreateBrokerOptions } from './broker-options.js'
import type { GrantsChangeScope, GrantsListenerKind } from './grants/grant-events.js'
import type { LedgerStorage, PersistedApp } from './grants/ledger-storage.js'
import type { DestroyResource, FailableTcpServer, FailableTcpSocket, FailableUdpSocket, SocketUsage } from './handles/handle-contracts.js'
import type { PortRange, TakenPort } from './policy/bind.js'
import type { BrokerFsMethods } from './fs-contracts.js'
import type { BrokerWebMethods } from './web-context-contracts.js'
import type { BrokerEmbedMethods } from './embed-contracts.js'
import type { BrokerSecretsMethods } from './secrets-contracts.js'
import type { BrokerPresenceGrants } from './presence-grant-contracts.js'
import type { PickedPath } from './grants/picked-path-ledger.js'
import type { DialSecure, FailableSecureTcpSocket } from './secure-dial-contracts.js'
import type { FailableSecureTcpServer, TlsListenerReport } from './secure-listen-contracts.js'
import type {
  BindScope,
  CapabilityKind,
  ConnectOptions,
  Datagram,
  Grant,
  GrantId,
  Handle,
  LookupAddress,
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
export type { BrokerFs, BrokerFsMethods, BrokerFsSync, BrokerFsSyncMethods, OpenedFile, PickPath, PickPathResult, RawFileStat } from './fs-contracts.js'
export type { BrokerWebMethods, WebContextHost } from './web-context-contracts.js'
export type { BrokerEmbedMethods } from './embed-contracts.js'
export type { CreateBrokerOptions } from './broker-options.js'
export type { BrokerSecretsMethods, Keychain } from './secrets-contracts.js'
export type { BrokerFetchMethods, BrokerPresenceGrants, FetchSlot } from './presence-grant-contracts.js'
export type { PickedPath } from './grants/picked-path-ledger.js'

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
 *
 * `localPort` is the port to dial from, on the IPv4 wildcard address. The broker's `net.connect` passes it only for a holder whose `tcp.router`
 * pattern covers it (`ConnectOptions.localPort`); a caller of its own that has checked its own rule for it may pass it too.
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
}

/**
 * Binds a UDP socket to a free port inside `ranges` -- every range already
 * returned by `checkBind` (policy/bind.ts), which is what makes "an ephemeral
 * port still lands inside what the user approved" structural rather than
 * remembered. An implementation MUST NOT bind outside them, and MUST fail with
 * 'limit' rather than widening when every port in them is taken.
 *
 * `scope` is the interface: `'local'` binds loopback only, `'network'` every
 * interface (ADR-0034). `localAddress` reports what was actually bound.
 *
 * `signal` fires the instant the grant authorising this bind is revoked while
 * the bind is still in flight, exactly as `Dial`'s does.
 *
 * `taken` names the ports this bind treats as taken: each is skipped as a port that fails to bind is, and a bind of one such port fails as a taken port does.
 */
export type Bind = (ranges: readonly PortRange[], signal: AbortSignal, scope: BindScope, taken?: TakenPort) => Promise<BoundUdpSocket>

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
export interface Broker extends BrokerPresenceGrants {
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
     * Separate from `isRegisteredSync` because installing and consenting are
     * different things (owner, 2026-09-16). An app can be loaded this session
     * with nothing granted to it, and an origin can hold grants restored from
     * disk before anything registers a manifest for it this run -- A158's
     * hydration seam exists precisely to make that second case true.
     */
    hasGrantsSync(origin: string): boolean
    /**
     * Is `capability` granted to `origin` now? SYNCHRONOUS, for a decision that can never wait for a person: the
     * permission check handler answers a page's `permissions.query` and Chromium's speculative checks from it.
     * Reads the ledger, never the manifest, so a declared kind nobody granted is false. Never throws.
     */
    heldSync(origin: string, capability: CapabilityKind): boolean
    /** The patterns `capability` is granted over to `origin` now, or undefined when it is not granted. Synchronous and never throws, like `heldSync`. */
    grantedPatternsSync(origin: string, capability: CapabilityKind): readonly Pattern[] | undefined
    /** Every origin the broker has an app loaded for this session. Synchronous
     * for the same reason `isRegisteredSync` is: it reads the in-memory ledger
     * and cannot fail. */
    registeredOriginsSync(): readonly string[]
    /**
     * Every site the browser's grants name, each once: the origins of the persisted apps, the origins registered this session, and the sites that hold a code grant (one that holds nothing else, such
     * as a site that only publishes through an integration, is named by that alone). For a one-time move of what an earlier version kept for a site, which must reach every site that may own it.
     * Synchronous and never throws, as `registeredOriginsSync` is; no integration is named.
     */
    grantedSitesSync(): readonly string[]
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
    /** Whether a system proxy applies to a direct dial of `host`:`port` by `origin`'s app (T20); false for a routed app. The loader dials with Node, which never sees the proxy, so it asks. Never throws. */
    reachBypassesProxy(origin: string, host: string, port: number): Promise<boolean>
    /** The TLS listeners `origin` holds now, for `orivon://report`: port, scope, certificate subject and expiry, handshakes failed and the last error code, never key material (security-model.md T11d). Allocates nothing and never throws. */
    tlsListenersSync(origin: string): readonly TlsListenerReport[]
    /**
     * The TCP ports the listeners of integration principals hold now, at either scope, for the gate that keeps every page away from them: a listener of one principal is reached by another
     * only through a grant. Read at each request a page makes, so it allocates a set and nothing else. Never throws.
     */
    integrationListenPortsSync(): ReadonlySet<number>
    /** The TCP ports `principal`'s listeners hold now, at either scope: what a declared range that is too wide to hold whole is narrowed to. Read at each ask, allocates a set and nothing else. Never throws. */
    listenPortsSync(principal: string): ReadonlySet<number>
    /** The TCP ports held now by any principal, a site's as an integration's: who holds a port a page is to take. Read at each ask, allocates a set and nothing else. Never throws. */
    listenedPortsSync(): ReadonlySet<number>
    /** Calls `listener` whenever a port starts being listened on or stops being listened on by every principal, so a reading of the above can be drawn again. Returns the unsubscribe. */
    onListenersChanged(listener: () => void): () => void
  }
  /**
   * `net` for the host instance of an integration that has a route and a loopback rule of its own (`CreateBrokerOptions.routeFor`, `loopbackGate`, `checkResolvedAnswers`, `ownAddress`, `answerRefused`): the same grants,
   * handles, socket allowance and listeners as `net`, so the instance is the integration it runs for, and only where its connections leave, which local ports it may
   * reach and whether a name's answers are held to the grant differ. A field left out is the broker's own.
   */
  netOn(on: Pick<CreateBrokerOptions, 'routeFor' | 'loopbackGate' | 'checkResolvedAnswers' | 'ownAddress' | 'answerRefused'>): Broker['net']
  readonly net: {
    /** Returns a `FailableTcpSocket` -- a `TcpSocket` plus one broker-internal
     * escape hatch, see handle-contracts.ts. */
    connect(origin: string, opts: ConnectOptions): Promise<FailableTcpSocket>
    /**
     * TLS terminated on the trusted side (ADR-0017) -- checked against
     * `https.connect`, a SEPARATE grant from `tcp.connect` above, matched by
     * the hostname itself, plus the resolved addresses whenever the app's
     * options stop the certificate binding that name (../net-connect-
     * secure.ts). Returns `connect`'s socket shape plus the handshake facts.
     */
    connectSecure(origin: string, opts: SecureConnectOptions): Promise<FailableSecureTcpSocket>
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
    udpBind(origin: string, opts: { port: number, scope?: BindScope }): Promise<FailableUdpSocket>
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
    listen(origin: string, opts: { port: number, scope?: BindScope }): Promise<FailableTcpServer>
    /**
     * `listen` serving TLS (ADR-0120): the same grant, scope rule and refusals, the handshake run here on the trusted
     * side with the app's own certificate (`opts`, already shape-checked at the IPC boundary), and every connection delivered only once its
     * handshake has completed, carrying what it established. Credentials the runtime cannot load reject `'invalid'`.
     */
    listenSecure(origin: string, opts: SecureListenOptions): Promise<FailableSecureTcpServer>
    /** `orivon.net.lookup` (d-0030) -- bounded by the origin's tcp.connect/https.connect/udp.send grants; see capability-api.ts's own OrivonNet.lookup doc for the full spec. */
    lookup(origin: string, opts: { hostname: string }): Promise<readonly LookupAddress[]>
  }
  /** `BrokerFsMethods` -- ./fs-contracts.js, alongside the types it is built from. */
  readonly fs: BrokerFsMethods
  /**
   * The APP KEYS half of capability-api.ts's "Two kinds of identity" --
   * per-origin, silent, checked against a live `id` grant whose `patterns`
   * are the curves that grant actually names (manifest.ts's
   * `IdCapability.curves`). NOT `requestIdentity` (the NAMED IDENTITIES
   * half): that one is an alias of the wallet code `NOSTR_0_1` asked
   * through `use`, so it has no `Broker` entry point here.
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
  /** `orivon.use`: the plan, the grants and the call checks of standard codes (./use-contracts.ts). */
  readonly use: BrokerUseMethods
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
   * exactly `capabilities`. The writers are the install question's decline
   * branch, the site-info switches and a pressed Deny on `app.requestGrant`. Never rejects on a failed persist: this value can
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
   * pushing its own event. A change to a standard-code grant says `'code'`, by the origin
   * that holds the grant or offers the integration that does. Returns the unsubscribe. `kind` says what the listener is: the line logged when one throws names it.
   */
  onGrantsChanged(listener: (origin: string, scope?: GrantsChangeScope) => void, kind?: GrantsListenerKind): () => void
  /**
   * Session teardown, not revocation (handle-contracts.md): closes every
   * live handle of `origin` gracefully, `fs.userSelected` ones included.
   * Idempotent; an origin with no handles is the common case. It touches no
   * grant: a route change of an app calls it too, and the page stays open.
   */
  dropOrigin(origin: string): Promise<void>
  /**
   * Ends every socket, listener and call in flight that the integrations `match` accepts opened under a network grant (all
   * of them when omitted), `revoked`, and leaves their grants as they are: the next connect is served. For a change under a live
   * socket that no grant made: the route of the site that offers the integration or of the whole browser moved, or the integration
   * was turned off. Resolves once they are told, as `revoke` does.
   */
  revokeIntegrations(match?: (principal: string) => boolean): Promise<void>
  /**
   * The origin's last document closed: what its site was given for this visit only (a code grant answered
   * Only this time, a Not now) ends. A remembered grant stays, and so does everything of an integration the
   * site offers.
   */
  endVisit(origin: string): Promise<void>
  /**
   * Takes away every standard-code grant the site itself holds, remembered ones and the stored file included,
   * and never an integration's. Rejects `internal`, with nothing forgotten, when the stored file cannot be
   * removed. `forgetOrigin` does this as part of taking an app away; call it alone for an origin that is not
   * an app, such as a local file.
   */
  forgetCodeGrants(origin: string): Promise<void>
  /**
   * Takes away the standard-code grants of every site, remembered ones and the stored files included, and never an
   * integration's: Clear browsing data's site settings call this. Every site is tried; rejects `internal` after the last
   * when a stored file could not be removed, and the sites whose file was refused keep their grants.
   */
  forgetAllSiteCodeGrants(): Promise<void>
  /** The principals of the integrations the grant ledger holds a capability kind for, stored or live, never a site's or an extension's. Main's alone, for the start pass that takes back what no installed integration lists: it lists and grants nothing. */
  integrationPrincipalsWithKinds(): Promise<readonly string[]>
}
