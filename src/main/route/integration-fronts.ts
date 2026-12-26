// The fronts that carry a host on the integration path, assembled once for the route subsystem: the name front for the sessions that follow the
// computer, the bridge for the sessions whose setting Orivon cannot copy, the tunnel fronts' option, and the name relay's. They share one table, one
// question to the verifier host and one listener to dial for content, and each keeps counts of its own for the report. Electron-free over the calls it is handed.

import type { Socket } from 'node:net'
import type { RouteProvider } from '../../broker/route/provider.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import { DIRECT_ROUTE } from '../../protocols/route-pace.js'
import { askNameOutcome } from '../verifier/name-outcome-asker.js'
import { LISTENER_KEY, verifierPortFor } from '../verifier/loopback-port.js'
import { startNameFront } from '../verifier/name-front.js'
import type { NameFront } from '../verifier/name-front.js'
import { createAskLimit, createKeyedAskLimit } from './ask-limit.js'
import { watchOutcomes } from './front-endpoints-test-seam.js'
import { FrontRefusal } from './front.js'
import { createHostConnections } from './host-connections.js'
import { dialledAddresses } from './front-addresses.js'
import { startBridgeFront } from './bridge/bridge-front.js'
import type { BridgeFront } from './bridge/bridge-front.js'
import { createBridgeCounts } from './bridge/bridge-counts.js'
import type { BridgeReading } from './bridge/bridge-counts.js'
import { createFrontCounts, registerFrontCounts } from './integration-counts.js'
import { createNameRefusals } from './name-refusals.js'
import type { NameRefusalWord } from './name-refusals.js'
import type { IntegrationShared } from './integration-opener.js'
import { CHROMIUM_CONNECT_WAIT_MS, createIntegrationOpener, MAX_ADDRESSES_TRIED, NAME_UNDECIDED } from './integration-opener.js'
import { keepListening } from './listening-front.js'
import type { ListeningFront } from './listening-front.js'
import type { RouteChallengeSource } from './lookup-session.js'
import { mainRoutePace } from './main-pace.js'
import type { DirectLookup, RelayIntegration } from './name-relay/relay-opener.js'
import { createRelayFailures } from './name-relay/relay-failures.js'
import type { RefusalWord } from './name-relay/relay-failures.js'
import { connectDirect } from '../../broker/route/proxy-upstream.js'
import type { TunnelKind } from './route-state.js'
import { createTunnelIntegration } from './tunnel-integration.js'
import type { TunnelIntegration } from './tunnel-integration.js'

export interface IntegrationFrontsDeps {
  /** Which proxy the system names for the URL of an address the chain gave: T20's `resolveProxy` string (`systemProxyFor`), never asked about the name. */
  readonly systemAnswer: (url: string) => Promise<string>
  /** The same question for a name the person's order sent to the engine (`systemProxyForEngineName`), asked about the name itself. */
  readonly engineAnswer: (url: string) => Promise<string>
  /** The addresses this computer's own resolver gives a name the system sends outside any proxy. */
  readonly lookupDirect: DirectLookup
  /** The port the verifier listens on for https for a front on `tunnel` (undefined: on none); its choice for this run when left out. */
  readonly verifierPort?: (tunnel: TunnelKind | undefined) => number
  /** What the verifier host answers for a name; `askNameOutcome` when left out. */
  readonly askOutcome?: IntegrationShared['askOutcome']
  /** The computer's proxy answered a connection of the bridge with a request for a sign-in, which Orivon does not pass on: whoever switches the sessions that follow the computer back to its own handling is told, and whether the proxy's challenge is one only a connection can answer (NTLM, Negotiate). Nothing is done when left out. */
  readonly onSignIn?: (connectionBased: boolean) => void
  /** Starts the name front; `startNameFront` when left out. Testing only. */
  readonly startFront?: typeof startNameFront
  /** Starts the bridge; `startBridgeFront` when left out. Testing only. */
  readonly startBridge?: typeof startBridgeFront
}

export interface IntegrationFronts {
  /** The `integration` option the route hub gives the fronts of the shared identity and the tunnel profiles. */
  readonly tunnel: TunnelIntegration
  /** What the name relay's listener sends a host on the integration path to. */
  readonly relay: RelayIntegration
  /**
   * How an app's third-party reach opens a host on the integration path over the route `route` names (undefined: none, so straight from this computer). `tunnel` is the tunnel
   * profile the app's route leaves by (`RouteHub.kindOf`), read together with `route` when the request begins: the chain is asked on it, and on the host's own road for an app with no route.
   * `origin` is the app: the requests of one app wait for the chain in places of its own, so an app that names many hosts at once cannot take the places of another app or of a page.
   */
  readonly reach: { readonly through: (route: () => RouteProvider | undefined, tunnel: () => TunnelKind | undefined, origin: string) => Pick<RouteProvider, 'connect'> }
  /** Answers the proxy challenge of the name front's port, and of no other; undefined for a caller until the front listens. */
  readonly nameFrontCredentials: RouteChallengeSource
  /** The name front while it listens: its port is what a session that follows the computer is pointed at. */
  readonly nameFront: () => NameFront | undefined
  /** The bridge while it listens: its port is what a session whose setting Orivon cannot copy is pointed at, for every host. */
  readonly bridge: () => BridgeFront | undefined
  /** Answers the proxy challenge of the bridge's port, and of no other. */
  readonly bridgeCredentials: RouteChallengeSource
  /** What the bridge did, for a report: counts and fixed words, whether or not it listens. */
  readonly bridgeReading: () => BridgeReading
  /** The word the bridge noted in the last half minute for a host and port it did not carry, for the sheet over a tab; it outlives a restart of the bridge's listener. */
  readonly bridgeReasonFor: (host: string, port: number) => RefusalWord | undefined
  /** The word noted in the last half minute for a name on the integration path a front refused, for the sheet over a tab. */
  readonly nameReasonFor: (host: string, port: number) => NameRefusalWord | undefined
  /** Notes that a front refused the root-dot spelling of `host`, for the sheet over a tab. */
  readonly noteSpelling: (host: string, port: number) => void
  /** A session was given the bridge's sign-in in advance (`ok`), or was not: counted for the report. */
  readonly bridgePrimed: (ok: boolean) => void
  /** Starts the name front and the bridge. Rejects when one cannot listen, and each tries again by itself, with longer waits between tries, until it does or the fronts are disposed. Each starts only once while it listens. */
  readonly start: () => Promise<void>
  readonly dispose: () => Promise<void>
}

/** What an app's request is refused with when the system names a proxy for the connection the front would make: the app's request does not go through it. */
export const REACH_PROXY_APPLIES = 'A system proxy applies to this connection, and an app\'s direct request does not go through it.'
export { START_RETRY_MAX_MS, START_RETRY_MS } from './listening-front.js'

/** The URL a dial to `host:port` stands for, as the opener reads it. */
const urlOf = (host: string, port: number): string => `https://${host.includes(':') ? `[${host}]` : host}${port === 443 ? '' : `:${String(port)}`}/`

export function createIntegrationFronts (deps: IntegrationFrontsDeps): IntegrationFronts {
  const verifierPort = deps.verifierPort ?? verifierPortFor
  const nameRefusals = createNameRefusals()
  const shared: IntegrationShared = {
    router: NAME_ROUTER,
    refused: nameRefusals.note,
    connections: createHostConnections(),
    askOutcome: watchOutcomes(deps.askOutcome ?? askNameOutcome),
    verifierPort: (port, tunnel) => port === 443 ? verifierPort(tunnel) : undefined,
    verifierKey: LISTENER_KEY
  }
  const tunnelCounts = registerFrontCounts(createFrontCounts('tunnel'))
  const relayCounts = registerFrontCounts(createFrontCounts('relay'))
  // A report reads these as soon as they are registered, before the fronts they say are up exist: they look the fronts up when asked.
  const keepers: { name?: ListeningFront<NameFront>, bridge?: ListeningFront<BridgeFront> } = {}
  const nameCounts = registerFrontCounts(createFrontCounts('name', () => keepers.name?.current() !== undefined))
  const bridgeCounts = createBridgeCounts(() => keepers.bridge?.current() !== undefined)
  const bridgeFailures = createRelayFailures()
  const reachCounts = registerFrontCounts(createFrontCounts('reach'))
  const reachAsks = createKeyedAskLimit()
  const named = keepListening(async () => await (deps.startFront ?? startNameFront)({ shared, systemAnswer: deps.systemAnswer, engineAnswer: deps.engineAnswer, lookupDirect: deps.lookupDirect, counts: nameCounts }))
  keepers.name = named
  const bridged = keepListening(async () => await (deps.startBridge ?? startBridgeFront)({ shared, systemAnswer: deps.systemAnswer, engineAnswer: deps.engineAnswer, lookupDirect: deps.lookupDirect, onSignIn: deps.onSignIn ?? (() => {}), counts: bridgeCounts, failures: bridgeFailures }))
  keepers.bridge = bridged
  // An app's reach is HTTPS to an address or a name: the verifier's listener is no road for it, whose certificate Node does not trust, so content is not carried.
  // Its TLS is Node's, which reads no decision of the table, so it records none: a decision belongs to the connection Chromium's certificate check reads it for.
  const reachOpen = createIntegrationOpener({ ...shared, verifierPort: () => undefined, connections: { opened: () => {} }, router: { pathOf: (host) => NAME_ROUTER.pathOf(host), record: () => {}, decisionOf: () => undefined } })
  const direct = async (host: string, port: number, signal: AbortSignal): Promise<Socket> => {
    for (const address of dialledAddresses(await deps.lookupDirect(host, signal)).slice(0, MAX_ADDRESSES_TRIED)) {
      try {
        return await connectDirect(address, port, signal)
      } catch {
        if (signal.aborted) break
      }
    }
    throw new Error('no address of this name could be reached')
  }
  /** Node never sees a proxy, so a connection it makes straight from this computer is made only where the system names none for it (T20): an answer that cannot be had counts as a proxy. */
  const unproxied = async (answer: Promise<string>): Promise<void> => {
    const given = await answer.catch(() => 'PROXY')
    if (given.trim() !== 'DIRECT') throw new FrontRefusal(403, REACH_PROXY_APPLIES)
  }
  return {
    tunnel: createTunnelIntegration(shared, tunnelCounts),
    reach: {
      through: (route, tunnel, origin) => ({
        connect: async (host, port, signal) => {
          // The route in force when the request began is the one every dial of it uses: a tunnel switched off meanwhile never turns it into a direct connection nobody asked T20 about.
          // Its tunnel is read in the same turn, so the chain is asked on the route the dial leaves by; a route with no tunnel to name is refused, never asked on the host's own road.
          const provider = route()
          const asked = provider === undefined ? undefined : tunnel()
          if (provider !== undefined && asked === undefined) {
            reachCounts.refused('outcome-failed')
            throw new FrontRefusal(503, NAME_UNDECIDED)
          }
          return await reachOpen({ host, port, url: urlOf(host, port), signal }, {
            counts: reachCounts,
            pace: mainRoutePace(provider !== undefined),
            tunnel: asked,
            asks: reachAsks.of(origin),
            dialAddress: async (_target, address) => {
              if (provider !== undefined) return await provider.connect(address, port, signal)
              await unproxied(deps.systemAnswer(urlOf(address, port)))
              return await connectDirect(address, port, signal)
            },
            dialEngine: async (target) => {
              if (provider !== undefined) return await provider.connect(target.host, port, signal)
              await unproxied(deps.engineAnswer(urlOf(target.host, port)))
              return await direct(target.host, port, signal)
            }
          })
        }
      })
    },
    relay: { open: createIntegrationOpener(shared), counts: relayCounts, pace: DIRECT_ROUTE, asks: createAskLimit(), clientWaitMs: CHROMIUM_CONNECT_WAIT_MS, router: NAME_ROUTER },
    nameFront: named.current,
    nameFrontCredentials: (info) => named.current()?.credentials(info),
    bridge: bridged.current,
    bridgeCredentials: (info) => bridged.current()?.credentials(info),
    bridgeReading: bridgeCounts.reading,
    bridgeReasonFor: bridgeFailures.reasonFor,
    nameReasonFor: nameRefusals.reasonFor,
    noteSpelling: (host, port) => { nameRefusals.note(host, port, 'spelling') },
    bridgePrimed: bridgeCounts.primed,
    start: async () => {
      const fronts = [['name', named], ['bridge', bridged]] as const
      const settled = await Promise.allSettled(fronts.map(async ([, front]) => await front.start()))
      for (const [index, result] of settled.entries()) {
        if (result.status === 'rejected') throw new Error(`the ${fronts[index]?.[0] ?? 'name'} front did not start: ${result.reason instanceof Error ? result.reason.message : 'unexpected error'}`)
      }
    },
    dispose: async () => { await Promise.all([named.dispose(), bridged.dispose()]) }
  }
}
