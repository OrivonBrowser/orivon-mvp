// The bridge: a loopback front, with a secret of its own, that the sessions whose setting Orivon cannot copy are pointed at for every host. A host on
// the integration path is carried as the name front carries it (`createNameFrontOpen`); every other host is carried as the computer's own setting says,
// asked of the session that only follows it: straight to an address Chromium's resolver gave (public addresses, and the ones of a host the computer
// treats as local), or through the proxy it names, handed the name. It is the name relay's road (`createRelayCarrier`) over the same calls, and never
// looks a name up of its own. Electron-free over the calls it is handed.

import { createNameFrontOpen } from '../../verifier/name-front.js'
import { startRouteFront } from '../front.js'
import type { IntegrationShared } from '../integration-opener.js'
import type { RouteChallengeSource } from '../lookup-session.js'
import { createRelayFailures } from '../name-relay/relay-failures.js'
import type { RelayFailures } from '../name-relay/relay-failures.js'
import { createRelayCarrier, NO_LOOKUP } from '../name-relay/relay-opener.js'
import type { DirectLookup } from '../name-relay/relay-opener.js'
import type { UpstreamOptions } from '../../../broker/route/proxy-upstream.js'
import type { IsFoundName } from '../found-names.js'
import { createBridgeOpener } from './bridge-opener.js'
import type { BridgeCounts } from './bridge-counts.js'
import { bypassesProxies, createDirectAddresses } from './direct-addresses.js'

export interface BridgeFrontDeps {
  /** The table, the chain's answers and the verifier's listener, as every front that carries integration-path hosts has them. */
  readonly shared: IntegrationShared
  /** Which proxy the system names for a URL (`systemProxyFor`): asked about an address the chain gave, and about any other host by its own URL. */
  readonly systemAnswer: (url: string) => Promise<string>
  /** The same question for a name the person's order sent to the engine (`systemProxyForEngineName`). */
  readonly engineAnswer: (url: string) => Promise<string>
  /** The addresses Chromium's resolver gives a host the system sends outside any proxy. */
  readonly lookupDirect: DirectLookup
  /** The computer's proxy asked for a sign-in, which Orivon does not pass on; `connectionBased` says its challenge is one only a connection can answer (NTLM, Negotiate). */
  readonly onSignIn: (connectionBased: boolean) => void
  readonly counts: BridgeCounts
  /** How many connections of ordinary hosts the bridge carries at once: the relay's bound when left out. */
  readonly maxOpen?: number
  readonly upstream?: UpstreamOptions
  /** Where the words for each refusal are noted, for the sheet over a tab; the bridge's own when left out. */
  readonly failures?: RelayFailures
  /** Whether a host is a name under a found domain, which the bridge refuses: the browser's record when left out. */
  readonly found?: IsFoundName
  /** Testing only. */
  readonly secret?: string
}

export interface BridgeFront {
  readonly port: number
  readonly username: string
  readonly secret: string
  /** What a proxy challenge from this front's port is answered with; undefined for a challenge from anything else. */
  readonly credentials: RouteChallengeSource
  /** Ends every connection and stops listening. */
  readonly close: () => Promise<void>
}

export async function startBridgeFront (deps: BridgeFrontDeps): Promise<BridgeFront> {
  const { counts } = deps
  const integration = createNameFrontOpen({ shared: deps.shared, systemAnswer: deps.systemAnswer, engineAnswer: deps.engineAnswer, lookupDirect: deps.lookupDirect, counts: counts.front, ...(deps.upstream === undefined ? {} : { upstream: deps.upstream }) })
  const ordinary = createRelayCarrier({
    // What Chromium never sends to a proxy it does not send to the computer's either, whatever the system's answer: the sessions' `<-loopback>` brought those requests here.
    systemAnswer: async (url) => bypassesProxies(url) ? 'DIRECT' : await deps.systemAnswer(url),
    lookupDirect: deps.lookupDirect,
    directAddresses: createDirectAddresses({ systemAnswer: deps.systemAnswer }),
    // The proxy is handed the name, as Chromium would hand it: Orivon looks nothing up for a host that goes through one.
    byName: true,
    ordinaryRoads: true,
    ...NO_LOOKUP,
    // Counted by the opener, in words; what the relay's sheet reads is the relay's own.
    failures: deps.failures ?? createRelayFailures(),
    connected: (_target, _address, road) => { if (road === 'DIRECT') counts.direct() },
    ...(deps.maxOpen === undefined ? {} : { maxOpen: deps.maxOpen }),
    ...(deps.upstream === undefined ? {} : { upstream: deps.upstream })
  })
  const open = createBridgeOpener({
    pathOf: (host) => deps.shared.router.pathOf(host),
    integration,
    ordinary: async (target, forwarded) => await ordinary(target, { forwarded }),
    onSignIn: deps.onSignIn,
    counts,
    ...(deps.found === undefined ? {} : { found: deps.found })
  })
  const front = await startRouteFront({ open, ...(deps.secret === undefined ? {} : { secret: deps.secret }) })
  return {
    port: front.port,
    username: front.username,
    secret: front.secret,
    credentials: (info) => info.isProxy && info.host === '127.0.0.1' && info.port === front.port ? { username: front.username, password: front.secret } : undefined,
    close: front.close
  }
}
