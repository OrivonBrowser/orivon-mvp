// The options `createBroker` takes: the adapters and policies it is built from. Split out of
// ./broker-contracts.ts, which keeps the broker's own surface and re-exports this name.

import type { DnsResolveOptions } from './dns/options.js'
import type { CodeGrantStorage } from './grants/code-grant-storage.js'
import type { MeterStorage } from './grants/meter-storage.js'
import type { LedgerStorage } from './grants/ledger-storage.js'
import type { StandardRegistryView, StandardSwitch } from './use-contracts.js'
import type { ConnectDenialReason, Resolver } from './policy/connect.js'
import type { BroadcastCheck } from './policy/lan-send.js'
import type { RouteBrokerOptions } from './route/provider.js'
import type { SystemProxy } from './system-proxy/way.js'
import type { BrokerFs, PickPath } from './fs-contracts.js'
import type { WebContextHost } from './web-context-contracts.js'
import type { Keychain, LentSeedReader } from './secrets-contracts.js'
import type { DialSecure } from './secure-dial-contracts.js'
import type { Bind, Dial, Listen, ListenSecure, ProxyProbe } from './broker-contracts.js'
import type { InterfaceTable } from './policy/local-addresses.js'
import type { LookupAddress } from '../contracts/index.js'

/**
 * A loopback port that nothing listens on and the broker keeps so (../adapters/closed-port.ts builds it). A connection to a port held for another principal dials this one instead, on the
 * same addresses, so the system answers in its own time and words.
 */
export interface ClosedPort {
  /** The port, or undefined while none is picked (the run's first moments, and just after `taken`). */
  current (): number | undefined
  /** A dial to `port` connected: something listens there now. It is dropped for good and another is picked in the background; any other port is ignored. */
  taken (port: number): void
}

/**
 * What a bind reads of the own-loopback check: whether `caller` may not listen on, or bind, `port`, read live at each ask. It holds the listeners Orivon runs and the port kept closed, and a port
 * an integration's declaration lists only while something really listens on it (`takenPorts`, which adds the broker's own record of listeners): a declaration holds nothing for a bind.
 * `snapshot`, when it has one, reads the held ports once and answers for each port from that read: a bind that tries many ports asks it once per call, not once per port, and the broker's landing check stays the live read.
 */
export type BindHeldPort = ((port: number, caller: string) => boolean) & {
  readonly snapshot?: (caller: string) => (port: number) => boolean
}

/**
 * Whether `caller` may not dial `port` on this machine, read live at each ask: the check of a connection, a secure connection and a datagram. A bind reads `forBind` instead; with none, this
 * check answers a bind too.
 */
export type OwnLoopbackPort = ((port: number, caller: string) => boolean) & {
  readonly forBind?: BindHeldPort
  /** The check of a datagram: this check, with the UDP sockets of other principals where it reads the TCP listeners of them for a connection. With none, this check answers a datagram too. */
  readonly forDatagram?: (port: number, caller: string) => boolean
}

export interface CreateBrokerOptions extends RouteBrokerOptions {
  readonly dial: Dial
  readonly dialSecure: DialSecure
  readonly bind: Bind
  /**
   * The dial and bind of a network node, a caller that talks to peers by their bare IPv4 addresses: on a network with only IPv6 they are written inside its translator's
   * prefix (../adapters/node-nat64.ts). `applies` is read per call; a connection to this computer and every other caller take `dial` and `bind`.
   */
  readonly nodeWay?: { readonly applies: (caller: string) => boolean, readonly dial: Dial, readonly bind: Bind }
  readonly listen: Listen
  /** `orivon.net.listenSecure`'s real TLS listener (ADR-0120) -- ../adapters/tls-listen-adapter.ts's `listenSecureTcp`. */
  readonly listenSecure: ListenSecure
  readonly resolve: Resolver
  readonly proxyConfigured: ProxyProbe
  /**
   * The ports of this computer the system's proxy is named on, read for each listen. Each is taken for a listener of every caller, whether or not the proxy's program runs: a site that listens there
   * while it does not is sent what every other program hands the proxy (T20). Never rejects; without it none is held.
   */
  readonly proxyPorts?: () => Promise<ReadonlySet<number>>
  /**
   * The proxy the system sets, for the connections of an integration that is on no tunnel: each goes the way the system sends it (./system-proxy/). Every other caller is refused whatever leaves this computer while a proxy
   * applies (`proxyConfigured`), and so is an integration where this is left out.
   */
  readonly systemProxy?: SystemProxy
  /**
   * True for a loopback port Orivon listens on (verifier, local node, route front), and for one an installed integration's declaration says its page listens on unless `caller`
   * is that integration and no listener of another principal runs there: `connect` refuses this machine there whatever the grant says. `caller` is the principal key of the asking origin. Read per call. A datagram reads
   * `forDatagram`, which asks for UDP sockets where this asks for TCP listeners; a bind reads `forBind`: the listeners Orivon runs and the port kept closed, and no declaration (the listeners of other principals the broker records are added by `takenPorts`).
   */
  readonly ownLoopbackPort?: OwnLoopbackPort
  /**
   * Subscribes `listener` to the moments the broker reads again what a bind holds (`ownLoopbackPort`'s `forBind`) for the listeners already open: it then ends every listener a principal has on a port Orivon
   * itself listens on (a route front's, a node's, the verifier's), since a listener of Orivon's own may have come up on a port a page already listens on. The browser tells it at each change of the integration
   * registry and at no other moment, so such a listener ends the others at the next change, not when it opens. A declaration an integration adds ends nothing: it holds no port for a bind.
   * Returns the unsubscribe. Without it a listener opened before its port was held stays open.
   */
  readonly heldPortsChanged?: (listener: () => void) => () => void
  /**
   * A connection to a port held for another principal (`ownLoopbackPort`, `loopbackGate`) dials this port instead, on the same addresses and by the same call, so the system answers in
   * its own time, code and words, as for any closed port. With none, or while none is picked, a held port answers at once. Whoever builds it must hold the port for every caller
   * (`ownLoopbackPort`), so no listener is ever opened on it.
   */
  readonly closedPort?: ClosedPort
  /**
   * Test builds only: the loopback port that stands in for a server (`host:port`) a caller holds an `https.connect` or `tcp.connect` pattern for, or undefined for one that has none.
   * A secure connection to such a server dials this machine on that port and keeps the name for the handshake, so a fixture can answer for a real name; a plain one dials that
   * port in place of the server's, so a fixture can answer for a local node. It is asked only after the pattern check and never widens it: a server no held pattern names is
   * refused before this is read.
   */
  readonly testServer?: (server: string) => number | undefined
  /**
   * Only a host instance's net carries it (`Broker.netOn`). A `connectSecure` whose handshake binds the name to the peer dials whatever the name resolves to, which is how a site is
   * served (A245); with this set, the name is resolved once and every answer must pass the grant as `connect`'s do, so a name must answer public addresses, or an address a pattern names
   * (`localhost` included). A name on a route is the route's to resolve, and an address literal is its own answer.
   */
  readonly checkResolvedAnswers?: boolean
  /**
   * Only a host instance's net carries it. Whether `address` is held by one of this computer's own interfaces, read at each dial. A name-bound `connectSecure` accepts the answer of a
   * fake-IP proxy (an address of 198.18.0.0/15) only when this is set and says the address is none of this computer's: a tunnel interface of such a proxy usually holds an address of
   * the range itself, and a name that answered it would reach every listener bound to all interfaces. Without it, a fake-IP answer is refused like any private one.
   */
  readonly ownAddress?: (address: string) => boolean
  /**
   * Only a host instance's net carries it. Told the broker's own reason (`ConnectDenialReason`: never an app-visible word) when a `connectSecure` is refused for what the name answered or for the
   * pattern it matched, once for each refused dial, so the browser can say why in its own record. Told nothing of the host, the address or the origin: the app is told `denied`, or for what the name answered what it is told of a name that does not exist (`capabilities/name-not-found.ts`).
   */
  readonly answerRefused?: (reason: ConnectDenialReason) => void
  /** `orivon.net.lookup`'s real DNS call (d-0030) -- ../adapters/node-adapters.ts's `resolveLookup`. */
  readonly resolveLookup: (hostname: string, asker?: string) => Promise<readonly LookupAddress[]>
  /** How `orivon.net.resolve` asks DNS; absent, it is refused (./dns/options.ts). */
  readonly dns?: DnsResolveOptions
  /** This computer's network cards as `os.networkInterfaces` lists them, read per call; absent, `net.localAddresses` answers none. */
  readonly interfaces?: () => InterfaceTable
  /** True for the address where one of this computer's networks delivers to every device at once (./adapters/network-broadcasts.ts), asked per datagram. Omitted, a `udp.send.lan` grant reaches nothing. */
  readonly isNetworkBroadcast?: BroadcastCheck
  /** Whether a tab with a tunnel choice shows or is loading `origin`, which `routeFor` does not say. Omitted, none does. */
  readonly tunnelledByTab?: (origin: string) => boolean
  /** Clock, read once per grant -- `Grant.grantedAt`. Injected so a test can freeze it. */
  readonly now: () => number
  readonly fs: BrokerFs
  readonly keychain: Keychain
  /**
   * Present in a private session and in no other process, whether or not an identity was lent: the profile's identity seed, read-only. Its
   * presence is what makes `orivon.secrets` seal nothing here (`encrypt` rejects `unavailable`, `available()` is false), and `decrypt` opens with
   * it for an integration's principal and for no site. Never read by `orivon.id`, which keeps the session's own seed.
   */
  readonly lentSeed?: LentSeedReader
  /** `orivon.fs.userSelected`'s real OS picker (see `PickPath`'s own doc). */
  readonly pickPath: PickPath
  /**
   * Where `GrantLedger`'s version floor survives a restart (A57,
   * `docs/open-questions.md`). Optional so every existing caller of this
   * function keeps working unchanged: omitting it is the in-memory-only
   * behaviour, not a degraded mode.
   */
  readonly ledgerStorage?: LedgerStorage
  /** Where remembered standard-code grants survive a restart. Omitted, they live in memory only, as in a private window. */
  readonly codeGrantStorage?: CodeGrantStorage
  /** Where each holder's use of a metered group today survives a restart. Omitted, it lives in memory only, as in a private window. */
  readonly meterStorage?: MeterStorage
  /** The standards a page may ask for with `orivon.use`. Omitted, every code is unknown and a call is `unavailable`. */
  readonly standards?: StandardRegistryView
  /** The person's switch on each standard. Omitted, every standard is on, which is only a test's broker: the shell always gives it. */
  readonly standardSwitch?: StandardSwitch
  readonly webContextHost?: WebContextHost
  /** The picker guard's real inputs beyond `fs.dataRoot()`: every other profile directory, and where private sessions live and how to recognise one by name. Both called fresh per pick, not once at broker creation, so one created after startup is covered like an existing one (./transport/picker-guard-wiring.ts). */
  readonly additionalProtectedRoots?: () => readonly string[]
  readonly privateSessionGuard?: () => { readonly tempDir: string, readonly isPrivateDirName: (name: string) => boolean }
  /** Tells the person why their pick was refused, injected like `webContextHost` so the picker guard never imports `electron` itself. Omitted, the refusal stays silent to the person; the app-facing outcome (a plain cancellation, never a distinguishable error) is identical either way. */
  readonly notifyPickRefused?: (info: { readonly origin: string, readonly appName: string | undefined, readonly reason: string }) => void
}
