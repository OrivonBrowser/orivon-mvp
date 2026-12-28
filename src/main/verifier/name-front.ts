// The loopback front for the sessions that follow the computer: it listens from the start, answers the proxy challenge of the sessions
// pointed at it through `credentials`, and carries a host on the integration path as `integration-opener.ts` decides. What it dials is
// what the computer would do for the same URL: it asks the system which proxy applies, then goes straight, or through that proxy by
// address for an address the name chain gave and by name for a name the person's order sent to the engine, which only the proxy
// resolves. An address is asked about as an address, so a script of the system never sees the name; only a name of the engine is
// asked about by name. It never looks a name up through a resolver of its own. Electron-free over the calls it is handed.

import type { Socket } from 'node:net'
import type { RelayFailures } from '../route/name-relay/relay-failures.js'
import { createRelayCarrier, NO_LOOKUP } from '../route/name-relay/relay-opener.js'
import type { DirectLookup } from '../route/name-relay/relay-opener.js'
import type { UpstreamOptions } from '../../broker/route/proxy-upstream.js'
import { createAskLimit } from '../route/ask-limit.js'
import { startRouteFront } from '../route/front.js'
import type { FrontTarget } from '../route/front.js'
import { createFrontCounts, registerFrontCounts } from '../route/integration-counts.js'
import type { FrontCounts } from '../route/integration-counts.js'
import { CHROMIUM_CONNECT_WAIT_MS, createIntegrationOpener } from '../route/integration-opener.js'
import type { IntegrationRoute, IntegrationShared } from '../route/integration-opener.js'
import type { RouteChallengeSource } from '../route/lookup-session.js'
import { DIRECT_ROUTE } from '../../protocols/route-pace.js'

export interface NameFrontDeps {
  /** The table, the chain's answers and the verifier's listener, as every front that carries these hosts has them. */
  readonly shared: IntegrationShared
  /** Which proxy the system names for the URL of an address the chain gave (`systemProxyFor`): it is never asked about the name, which a script of the system could resolve. */
  readonly systemAnswer: (url: string) => Promise<string>
  /** The same question for a name the person's order sent to the engine (`systemProxyForEngineName`), asked about the name itself as Chromium's own path would. */
  readonly engineAnswer: (url: string) => Promise<string>
  /** The addresses this computer's own resolver gives a name the system sends outside any proxy: Chromium's resolver on the session that follows the system, with Secure DNS as the person set it. */
  readonly lookupDirect: DirectLookup
  /** How many connections the front carries at once. */
  readonly maxOpen?: number
  readonly upstream?: UpstreamOptions
  /** What a report says of this front; made, and registered for the report, when left out. */
  readonly counts?: FrontCounts
  /** Testing only. */
  readonly secret?: string
}

export interface NameFront {
  readonly port: number
  readonly username: string
  readonly secret: string
  /** What a proxy challenge from this front's port is answered with; undefined for a challenge from anything else. */
  readonly credentials: RouteChallengeSource
  /** Ends every connection and stops listening. */
  readonly close: () => Promise<void>
}

/** Failures are counted by the front's own counts, which hold no host. */
const forgetsFailures: RelayFailures = { note: () => {}, reasonFor: () => undefined }

/** What `createNameFrontOpen` needs of `NameFrontDeps`, with the counts the front reports under. */
export type NameFrontOpenDeps = Omit<NameFrontDeps, 'secret' | 'counts'> & { readonly counts: FrontCounts }

/**
 * `open` of a front for the sessions that follow the computer: a host on the integration path is carried as `integration-opener.ts` decides,
 * through the road the computer's own setting gives (an address the chain gave, or a name the engine is to look up). The name front and the
 * bridge are this over their own counts and their own places for connections waiting on the chain.
 */
export function createNameFrontOpen (deps: NameFrontOpenDeps): (target: FrontTarget) => Promise<Socket> {
  const carry = createRelayCarrier({
    systemAnswer: deps.systemAnswer,
    engineAnswer: deps.engineAnswer,
    lookupDirect: deps.lookupDirect,
    failures: forgetsFailures,
    byName: true,
    ...NO_LOOKUP,
    ...(deps.maxOpen === undefined ? {} : { maxOpen: deps.maxOpen }),
    ...(deps.upstream === undefined ? {} : { upstream: deps.upstream })
  })
  // The sessions that follow the computer are on no tunnel profile: the chain is asked on the host's own road.
  const route: IntegrationRoute = {
    counts: deps.counts,
    pace: DIRECT_ROUTE,
    tunnel: undefined,
    asks: createAskLimit(),
    clientWaitMs: CHROMIUM_CONNECT_WAIT_MS,
    dialAddress: async (target, address) => await carry(target, { pinned: [address] }),
    dialEngine: async (target) => await carry(target, { engine: true })
  }
  const opener = createIntegrationOpener(deps.shared)
  return async (target) => await opener(target, route)
}

export async function startNameFront (deps: NameFrontDeps): Promise<NameFront> {
  const counts = deps.counts ?? registerFrontCounts(createFrontCounts('name'))
  const front = await startRouteFront({
    open: createNameFrontOpen({ ...deps, counts }),
    ...(deps.secret === undefined ? {} : { secret: deps.secret })
  })
  return {
    port: front.port,
    username: front.username,
    secret: front.secret,
    credentials: (info) => info.isProxy && info.host === '127.0.0.1' && info.port === front.port ? { username: front.username, password: front.secret } : undefined,
    close: front.close
  }
}
