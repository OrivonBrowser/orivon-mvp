// The fronts that carry a host on the integration path, assembled once for the route subsystem: the name front for the sessions that follow the
// computer, the tunnel fronts' option, and the name relay's. They share one table, one question to the verifier host and one listener to dial for
// content, and each keeps counts of its own for the report. Electron-free over the calls it is handed.

import { NAME_ROUTER } from '../../protocols/name-router.js'
import { DIRECT_ROUTE } from '../../protocols/route-pace.js'
import { askNameOutcome } from '../verifier/name-outcome-asker.js'
import { loopbackPort } from '../verifier/loopback-port.js'
import { startNameFront } from '../verifier/name-front.js'
import type { NameFront } from '../verifier/name-front.js'
import { createFrontCounts, registerFrontCounts } from './integration-counts.js'
import type { IntegrationShared } from './integration-opener.js'
import { createIntegrationOpener } from './integration-opener.js'
import type { RouteChallengeSource } from './lookup-session.js'
import type { DirectLookup, RelayIntegration } from './name-relay/relay-opener.js'
import { createTunnelIntegration } from './tunnel-integration.js'
import type { TunnelIntegration } from './tunnel-integration.js'

export interface IntegrationFrontsDeps {
  /** Which proxy the system names for a URL: T20's `resolveProxy` string (`systemProxyFor`). */
  readonly systemAnswer: (url: string) => Promise<string>
  /** The addresses this computer's own resolver gives a name the system sends outside any proxy. */
  readonly lookupDirect: DirectLookup
  /** The port the verifier listens on for https; its choice for this run when left out. */
  readonly verifierPort?: () => number
  /** What the verifier host answers for a name; `askNameOutcome` when left out. */
  readonly askOutcome?: IntegrationShared['askOutcome']
}

export interface IntegrationFronts {
  /** The `integration` option the route hub gives the fronts of the shared identity and the tunnel profiles. */
  readonly tunnel: TunnelIntegration
  /** What the name relay's listener sends a host on the integration path to. */
  readonly relay: RelayIntegration
  /** Answers the proxy challenge of the name front's port, and of no other; undefined for a caller until the front listens. */
  readonly nameFrontCredentials: RouteChallengeSource
  /** The name front while it listens: its port is what a session that follows the computer is pointed at. */
  readonly nameFront: () => NameFront | undefined
  /** Starts the name front. Rejects when it cannot listen, and starts only once. */
  readonly start: () => Promise<void>
  readonly dispose: () => Promise<void>
}

export function createIntegrationFronts (deps: IntegrationFrontsDeps): IntegrationFronts {
  const verifierPort = deps.verifierPort ?? loopbackPort
  const shared: IntegrationShared = {
    router: NAME_ROUTER,
    askOutcome: deps.askOutcome ?? askNameOutcome,
    verifierPort: (port) => port === 443 ? verifierPort() : undefined
  }
  const tunnelCounts = registerFrontCounts(createFrontCounts('tunnel'))
  const relayCounts = registerFrontCounts(createFrontCounts('relay'))
  const nameCounts = registerFrontCounts(createFrontCounts('name'))
  let listening: Promise<NameFront> | undefined
  let front: NameFront | undefined
  return {
    tunnel: createTunnelIntegration(shared, tunnelCounts),
    relay: { open: createIntegrationOpener(shared), counts: relayCounts, pace: DIRECT_ROUTE, router: NAME_ROUTER },
    nameFront: () => front,
    nameFrontCredentials: (info) => front?.credentials(info),
    start: async () => {
      listening ??= startNameFront({ shared, systemAnswer: deps.systemAnswer, lookupDirect: deps.lookupDirect, counts: nameCounts })
      front = await listening
    },
    dispose: async () => {
      const closing = front
      front = undefined
      await closing?.close()
    }
  }
}
