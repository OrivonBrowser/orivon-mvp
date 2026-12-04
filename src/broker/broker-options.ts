// The options `createBroker` takes: the adapters and policies it is built from. Split out of
// ./broker-contracts.ts, which keeps the broker's own surface and re-exports this name.

import type { CodeGrantStorage } from './grants/code-grant-storage.js'
import type { MeterStorage } from './grants/meter-storage.js'
import type { LedgerStorage } from './grants/ledger-storage.js'
import type { StandardRegistryView, StandardSwitch } from './use-contracts.js'
import type { Resolver } from './policy/connect.js'
import type { RouteBrokerOptions } from './route/provider.js'
import type { BrokerFs, PickPath } from './fs-contracts.js'
import type { WebContextHost } from './web-context-contracts.js'
import type { Keychain, LentSeedReader } from './secrets-contracts.js'
import type { DialSecure } from './secure-dial-contracts.js'
import type { Bind, Dial, Listen, ListenSecure, ProxyProbe } from './broker-contracts.js'
import type { LookupAddress } from '../contracts/index.js'

/** What the net path asks of main to serve an integration (`integration:<origin>#<declarationId>`) as a caller. */
export interface IntegrationEgress {
  /**
   * Whether the integration holds a network grant now: it is installed, switched on and of a type that reaches the
   * network (Network node, Data gathering or Tunnel). Read on every call. Whoever turns it false calls
   * `Broker.revokeIntegrations` too, because a socket already open is not asked again.
   */
  readonly holds: (principal: string) => boolean
  /**
   * The servers (`host:port`) the integration is held to now, read on every call alongside `holds`. Defined: its `connectSecure` reaches exactly these
   * names and ports, and its `connect` and `lookup` are refused. Undefined: it reaches whatever the egress rule allows, as its type does. Whoever
   * changes the list calls `Broker.revokeIntegrations` too, as for `holds`.
   */
  readonly servers?: (principal: string) => readonly string[] | undefined
  /** Test builds only: this machine is reachable too. It widens loopback and nothing else, never the local network. */
  readonly allowLoopback?: boolean
  /**
   * Test builds only: the loopback port that stands in for a server (`host:port`) a caller is held to, or undefined for one that has none. A secure
   * connection to such a server dials this machine on that port and keeps the declared name for the handshake, so a fixture can answer for a real name.
   * A server that is not held is refused before this is asked, and one with no stand-in is reached as it is.
   */
  readonly testServer?: (server: string) => number | undefined
}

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
  /** Which integrations may use `orivon.net`, and whether a test build may reach this machine. Omitted, none may. */
  readonly integrationEgress?: IntegrationEgress
  /** `orivon.net.lookup`'s real DNS call (d-0030) -- ../adapters/node-adapters.ts's `resolveLookup`. */
  readonly resolveLookup: (hostname: string) => Promise<readonly LookupAddress[]>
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
   * function -- every test in this codebase constructs `createBroker`
   * with no persistence in mind -- keeps working unchanged: omitting it is
   * exactly today's in-memory-only behaviour, not a degraded mode.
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
