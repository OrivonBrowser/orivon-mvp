// The production wiring of the control channel: builds the real Broker from its Electron-backed adapters and registers
// it on ipcMain (`registerBrokerIpc`, ./ipc.ts). The only file of the control channel's core that imports an `electron` value (./picker-dialog.ts
// is the OS picker's own); ./ipc.ts and the rest import types from it only, so their tests run under plain Node.

import { networkInterfaces } from 'node:os'
import { tabKindShowing } from '../../main/route/tab-tunnel.js'
import { wayOfPage } from '../../main/sessions/page-way.js'
import { ipcMain, MessageChannelMain, net, session } from 'electron'
import type { MessagePortMain, WebContents } from 'electron'
import type { Subsystem, SubsystemContext } from '../../main/registry.js'
import { publishBroker } from '../../main/registry.js'
import { createBroker } from '../index.js'
import type { Bind, CreateBrokerOptions } from '../broker-contracts.js'
import { dialTcp, listenTcp, nodeFs } from '../adapters/node-adapters.js'
import { dialTls } from '../adapters/tls-adapter.js'
import { listenSecureTcp } from '../adapters/tls-listen-adapter.js'
import { bindUdp } from '../adapters/udp-adapter.js'
import { createNat64 } from '../adapters/nat64.js'
import { bindThroughNat64, throughNat64 } from '../adapters/node-nat64.js'
import { createClosedPort } from '../adapters/closed-port.js'
import { codeGrantStorageFor } from '../grants/node-code-grant-storage.js'
import { meterStorageFor } from '../grants/node-meter-storage.js'
import { nodeLedgerStorage } from '../grants/node-ledger-storage.js'
import { cachingProxyProbe } from './proxy-probe.js'
import { foundNameJudge } from '../../main/route/found-domain-reading.js'
import { withoutIntegrationNames, withoutNames } from '../../main/route/integration-names.js'
import { systemProxyForApp } from '../../main/route/system-proxy.js'
import { systemProxyForIntegrations } from '../../main/route/integration-system-proxy.js'
import { chromiumResolvers } from '../../main/privacy/chromium-resolver.js'
import { QUIET_PORTS, heldNodePorts, keepClear, verifierPorts } from '../../main/verifier/loopback-port.js'
import { declaredListensOf } from '../../main/verifier/page-node.js'
import { ownLoopbackPortCheck } from './own-loopback-ports.js'
import { integrationTestServers } from '../../main/route/integration-test-seam.js'
import { liveRegistry } from '../../main/standards/live-registry.js'
import { standardSwitchOf } from '../../main/standards/standard-switch.js'
import { createWebContextHost } from '../../main/sessions/web-context-host.js'
import { createElectronKeychain, createLentSeedReader } from '../../main/keyring/electron-keychain.js'
import { noteReusedRequestId } from '../../main/diagnostics/request-id-notes.js'
import { SESSION_ONLY_STORAGE } from '../../main/keyring/seed-store.js'
import { devPasswordStorage } from '../../main/passwords/dev-password-storage.js'
import { createMainBareHost } from './bare-host.js'
import { createPortRegistry } from './relay/port-registry.js'
import { createPendingDials } from './pending-dials.js'
import { createPendingUses } from './pending-uses.js'
import { createControlLimiter } from './control-limiter.js'
import { additionalProtectedRoots, notifyPickRefused, privateSessionGuard } from './picker-guard-wiring.js'
import { createPickPath } from './picker-dialog.js'
import { createSyncFsPolicy } from './sync-fs-policy.js'
import { fail } from '../errors.js'
import { registerBrokerIpc, registerSyncFsIpc } from './ipc.js'
import type { FsTransport } from './dispatch/fs.js'
import type { PortLike, PortPair, PortTransport } from './relay/port-transport.js'

const NO_PORTS: ReadonlySet<number> = new Set()

/** A real `PortPair`, backed by an actual `MessageChannelMain`. The one place this module constructs one; a sealed integration host's sockets are given theirs from here (../../main/integration-host/). */
export function realPortPair (): PortPair {
  const { port1, port2 } = new MessageChannelMain()
  const wrapped: PortLike = {
    // `transfer` is `readonly unknown[]` at this structural boundary
    // (./relay/port-transport.ts's own PortPair.port2, `unknown` for the same
    // reason) but is ALWAYS, in production, an array of this module's own
    // freshly-minted MessagePortMain values -- the only thing anything in
    // this file ever puts in one (transport/relay/server.ts's AcceptedMessage.port,
    // the sole BrokerToRendererMessage member that carries a transferable
    // -- contracts/ipc.ts's own header rule 1). Cast at this one real-
    // Electron call site rather than widening MessagePortMain's own
    // `.postMessage` signature.
    // PASSING `undefined` AS THE TRANSFER LIST IS NOT THE SAME AS OMITTING
    // IT. Electron's MessagePortMain binding validates the argument when it
    // is present at all, so `postMessage(message, undefined)` throws
    // "transferables must be an array of MessagePorts" -- and that is every
    // ordinary data message, not just an accept. A plain object PortLike
    // accepts `undefined` happily, so unit tests cannot see this; the real
    // e2e caught it as every socket byte pump failing at once.
    postMessage: (message, transfer) => {
      if (transfer === undefined) port1.postMessage(message)
      else port1.postMessage(message, transfer as MessagePortMain[])
    },
    onMessage: (listener) => { port1.on('message', (event) => { listener(event.data) }) },
    onClose: (listener) => { port1.on('close', listener) },
    close: () => { port1.close() }
  }
  port1.start()
  return { port1: wrapped, port2 }
}

/**
 * Builds the production `Broker` and registers it on `ipcMain`. The one
 * place this module's `electron` value imports are used.
 *
 * `critical: true` (subsystem-run.ts's own doc on `Subsystem.critical`): if this
 * fails, no control channel is ever registered and every `orivon.*` call
 * from every app is unroutable for the rest of the run. `main/index.ts`
 * treats a critical failure here as fatal to startup rather than opening a
 * shell window with a dark capability layer (open-questions.md A51).
 */
export const brokerIpcSubsystem: Subsystem = {
  name: 'broker',
  critical: true,
  afterReady: (ctx: SubsystemContext) => {
    const realNow = (): number => Date.now()
    const mainBareHost = createMainBareHost()
    // Thrown rather than skipped: without the route store an app the person routed would go direct.
    const routes = ctx.routes
    if (routes === undefined) throw fail('internal', 'ctx.routes is not published -- the route subsystem is missing or misordered')
    // The names an app dials directly are resolved by Chromium's resolver, the one Secure DNS configures; node-adapters.ts's
    // `resolveHost` and `resolveLookup` use the system's, which never hears of that setting. A routed app resolves nothing
    // here: the name goes to its route.
    const resolvers = chromiumResolvers(async (host) => await net.resolveHost(host))
    const foundNames = foundNameJudge(routes)
    const testServers = integrationTestServers(process.env)
    // The loopback port a connection to a held port is dialled at, so the system answers it as it answers a closed port. It never lands where a listener is or may be: a port the browser or an installed integration's declaration holds.
    const routeFront = (port: number): boolean => routes.controller.challengeCredentials({ isProxy: true, host: '127.0.0.1', port }) !== undefined
    // Drawn from the quiet band the browser's own pickers draw from, which the system gives no outgoing connection and no `listen(0)` on its defaults, and those pickers skip it (`keepClear`): a route front or a listener of the browser's never lands on it.
    const closedPort = createClosedPort((port) => verifierPorts().has(port) || heldNodePorts().has(port) || routeFront(port) || declaredListensOf(ctx).some((range) => port >= range.lo && port <= range.hi), { band: QUIET_PORTS })
    keepClear(() => closedPort.current())
    // A network node's peers are bare IPv4 addresses, which a network with only IPv6 reaches through a translator alone.
    const nat64 = createNat64()
    // The node's own socket, so a port something holds on IPv4 is no reason to pass it over (that check is for an app's listener).
    const bind6: Bind = async (ranges, signal, scope, taken) => await bindUdp(ranges, signal, scope, taken, 'ipv6', () => 'local')
    const deps: CreateBrokerOptions = {
      dial: dialTcp,
      // `dialTls` -- ADR-0017's real node:tls stack, no override, no new
      // dependency. net.connectSecure now has a control-channel case too
      // (dispatch()'s 'net.connectSecure', via deliverTcpSocket) -- this
      // stays the one place that real dialler is wired in.
      dialSecure: dialTls,
      bind: bindUdp,
      nodeWay: {
        applies: (caller) => ctx.integrations?.entries().some((entry) => entry.principal === caller && entry.type === 'network-node') === true,
        dial: throughNat64(dialTcp, nat64),
        bind: bindThroughNat64(bindUdp, bind6, nat64)
      },
      listen: listenTcp,
      listenSecure: listenSecureTcp,
      resolve: resolvers.resolveHost,
      resolveLookup: resolvers.resolveLookup,
      interfaces: () => networkInterfaces(),
      tunnelledByTab: (origin) => tabKindShowing(origin) !== undefined,
      // An app the person routed is carried by its route and by nothing else; the others keep the direct path and T20. A route is never handed a name on the integration path: its far end would look the name up.
      // Nor a name under a domain found for a carrier other than the route, which would tell that route's far end what the person is about to open.
      routeFor: withoutNames(withoutIntegrationNames(routes.hub.routeFor), (key, host, way) => foundNames.refuses(key, host, way)),
      // A test build may stand a loopback port in for a name a held `https.connect` pattern names, after that pattern's check.
      ...(testServers !== undefined && { testServer: (server: string) => testServers.get(server) }),
      // T20's fail-closed check (security-model.md, docs/open-questions.md
      // A263): does the SYSTEM's proxy apply to this destination? Asked of a
      // session that only ever follows the system (../../main/route/system-proxy.ts),
      // not of the default session: while the whole browser is on the tunnel
      // that one is pointed at the tunnel's front and would always say "a
      // proxy", refusing every app the person left off the tunnel. It is one
      // question for every net capability, not an app-scoped one.
      proxyConfigured: cachingProxyProbe(async (url) => await systemProxyForApp(url)),
      // An integration on no tunnel is not refused behind that proxy: each of its connections goes the way the system sends it.
      systemProxy: systemProxyForIntegrations({ privateSession: ctx.privateSession }),
      // Told at each change of the integration registry and at no other moment: a route front or a node port that came up on a port a page listens on ends that listener at the next change, not when it comes up.
      // The registry is subscribed to once, as the broker is built, so it must be up by then (`main/subsystems.ts` lists it above this subsystem).
      heldPortsChanged: (listener) => ctx.integrations?.onChange(listener) ?? (() => {}),
      // The loopback listeners Orivon runs: an app's loopback grant never reaches them, as no page does (T12), and none listens on them. So are the ports an installed integration's declaration lists for its page's listeners,
      // against a dial only: held for that integration and the others of its package (same origin), another principal's `localhost:*` never reaches them, and a bind reads none of it (`forBind`: a declared port nothing
      // listens on is free to listen on). A declared port a listener of another principal took is held against that integration's own dial as well, so its dial never reaches a listener that is not its package's on a port the check holds (every port of a range of `HELD_RANGE_PORTS` or fewer, and the ports a wider range's integration listens on). The rows are read at every ask, and a registry that is not up holds none.
      ownLoopbackPort: ownLoopbackPortCheck({
        verifier: verifierPorts,
        nodes: heldNodePorts,
        declared: () => declaredListensOf(ctx),
        routeFront,
        closed: () => closedPort.current(),
        listenedByOthers: (caller) => ctx.broker?.app.listenedByOthersSync(caller) ?? NO_PORTS,
        boundByOthers: (caller) => ctx.broker?.app.boundByOthersSync(caller) ?? NO_PORTS
      }),
      closedPort,
      now: realNow,
      fs: nodeFs(ctx.app.getPath('userData')),
      ledgerStorage: nodeLedgerStorage(ctx.app.getPath('userData')),
      // A private window keeps what it was given in memory only, bar the integrations the person allowed there, whose code grants it reads.
      codeGrantStorage: codeGrantStorageFor(ctx.app.getPath('userData'), ctx.privateSession),
      // What each holder has used of a metered group today: kept beside the grants, and in a private window only in memory over a read-only copy.
      meterStorage: meterStorageFor(ctx.app.getPath('userData'), ctx.privateSession),
      // The standards a page may ask for with orivon.use: the read side of the process's one registry, never the registry itself.
      standards: liveRegistry().view,
      // The person's switch on each standard (Settings > Integrations > Standards): a standard that is off is asked for by no caller, and a grant held for it waits. A lazy read of `ctx.integrations`, and a registry that is not up reads as off.
      standardSwitch: standardSwitchOf(() => ctx.integrations),
      // orivon.fs.userSelected's real OS picker (L5-userselected), worded and
      // parented as `./picker-dialog.ts`'s own doc explains.
      pickPath: createPickPath(),
      // ADR-0033: the identity seed, OS-keyring-backed (Electron
      // `safeStorage`) or, absent a reachable keyring, generated fresh for
      // this process alone -- see ../../main/keyring/seed-store.ts for the
      // full "never falls back to plaintext" reasoning.
      // A private session keeps no identity past its end, so its seed lives in memory only. A test build that asked for the stand-in keyring seals the seed with it, as it does the node key vaults, so a run with no system keyring keeps its identity across a relaunch.
      keychain: createElectronKeychain(ctx.app.getPath('userData'), ctx.privateSession ? SESSION_ONLY_STORAGE : devPasswordStorage()),
      // A private session opens what its integrations sealed in the profile that opened it with that profile's identity, lent read-only, and seals nothing.
      ...(ctx.privateSession ? { lentSeed: createLentSeedReader(ctx.privateIdentity, devPasswordStorage()) } : {}),
      // ADR-0019's Electron escape hatch. A LAZY GETTER, not `ctx.broker`
      // itself -- `deps` is built here to CONSTRUCT the broker a few lines
      // below, so `ctx.broker` is not published yet; `web-context-host.ts`'s
      // own header explains why this must stay a thunk, resolved only once
      // `web.openContext` actually runs, well after `publishBroker` below.
      webContextHost: createWebContextHost(() => {
        if (ctx.broker === undefined) throw fail('internal', 'the broker is not published yet')
        return ctx.broker
      }),
      // The picker guard's real inputs -- `./picker-guard-wiring.ts`'s own header.
      additionalProtectedRoots: () => additionalProtectedRoots(ctx.app),
      privateSessionGuard,
      notifyPickRefused: (info) => { notifyPickRefused(info, ctx.showNotice) },
      // The worker host (provisional): its functions answer 'unavailable' until the shell has started it.
      bareHost: () => mainBareHost
    }
    const transport: PortTransport = { createPortPair: realPortPair, registry: createPortRegistry(), dials: createPendingDials(), uses: createPendingUses(), onReusedId: noteReusedRequestId, bare: createPortRegistry() }
    // fs.open's own per-origin lookup (A184) -- the same generic
    // createPortRegistry `transport.registry` above uses, over
    // FailableFileHandle instead of RegisteredSocket. One instance for the
    // subsystem's whole lifetime, exactly like `transport`. `dirRegistry`
    // (A195) is its DirectoryHandle counterpart, over FailableDirectoryHandle.
    const fsTransport: FsTransport = { registry: createPortRegistry(), dirRegistry: createPortRegistry() }
    const limiter = createControlLimiter(realNow)
    const broker = createBroker(deps)
    // publishBroker (src/main/registry.ts) is the one sanctioned way to set
    // ctx.broker -- it throws instead of silently overwriting if this ever
    // runs twice, so a later subsystem is guaranteed to read this same
    // instance rather than a second, disagreeing one.
    publishBroker(ctx, broker)
    // subsystems.ts lists ../../main/sessions/session-attribution.ts's own
    // subsystem above this one precisely so this is never undefined here --
    // thrown rather than silently skipping the check below, since a broker
    // channel enforcing origin without session would be a capability
    // enforcing less than it claims to (subsystem-run.ts's own doc on
    // `Subsystem.critical`, which this subsystem already carries).
    if (ctx.senderAttributed === undefined) throw fail('internal', 'ctx.senderAttributed is not published -- session-attribution subsystem is missing or misordered')
    // `ctx` itself, not a captured `ctx.requestGrant` -- see RequestGrantCtx's own doc (control-ctx.ts) for why.
    // A lazy read of `ctx.windowForSender`, same reason `webContextHost` above is a thunk:
    // it publishes only once the shell exists, well after this runs.
    // An extension is a caller of `use.*` while it is loaded: installed and on (an extension turned off or removed is unloaded).
    registerBrokerIpc(ipcMain, broker, transport, limiter, ctx, fsTransport, ctx.senderAttributed, (sender) => ctx.windowForSender?.(sender as WebContents), (id) => session.defaultSession.extensions.getExtension(id) != null, (sender, origin) => wayOfPage(sender as WebContents, origin))

    // ./sync-fs-policy.ts's createSyncFsPolicy calls straight through to
    // broker.fs.confineSync -- ADR-0016's synchronous grant-check/
    // confinement entry point on the SAME broker instance registerBrokerIpc
    // just wired, so a grant issued through any route (the app loader's
    // permission prompt later, src/main/dev-grant.ts's hook today) is live
    // for this channel the instant it lands on that one instance.
    registerSyncFsIpc(ipcMain, createSyncFsPolicy(broker), limiter, ctx.senderAttributed)
  }
}
