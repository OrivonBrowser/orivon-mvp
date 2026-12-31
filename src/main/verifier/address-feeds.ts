// What the verifier host is told of the address table, the name router and its own road: the address schemes integrations claim, the paths of the top-level
// domains and the domains found for a proxy, and whether its requests leave by a front that decides a name on the integration path, each in the config of a host
// that starts and in a message at every change while one runs.

import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import { ADDRESSES } from '../../protocols/address.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import { foundDomains } from '../route/tunnel-domains-subsystem.js'
import { hostRoadCarried, onHostRoad } from '../route/host-road.js'
import { onTunnelAnswered, onTunnelForgotten, tunnelsAnswered } from '../route/tunnel-answered.js'
import type { AnsweredRoute } from '../../protocols/verifier-host/protocol.js'
import type { NamePaths, ToHost } from '../../protocols/verifier-host/protocol.js'
import { followNamePaths, namePathsOf } from './name-paths.js'
import { FED_NAME_FORMS } from './name-router-feed.js'
import type { FoundSource } from './name-router-feed.js'
import { createSchemeClaimFeed } from './scheme-claims.js'

/** What a host that starts is given. */
export interface AddressFeeds {
  readonly protocolSchemes: () => readonly SchemeClaim[]
  readonly namePaths: () => NamePaths
  readonly requestsCarried: () => boolean
  /** The tunnels that have carried a response back so far, in the config of a host that starts; each later first one is a message to the host. */
  readonly tunnelsAnswered: () => readonly AnsweredRoute[]
  /** Reads the domains found for a proxy from `found` from now on, the browser's record when none is given: in the config of a host that starts, and in a message to the host at each change of it. The record opens after this module is loaded, so this is called once it has. Returns how to stop; nothing to stop when there is no record. */
  readonly followFound: (found?: FoundSource) => () => void
}

/** Starts telling the running host at every change of the address table's scheme claims, of the name router, of the domains found for a proxy and of the road of its requests. `send` says nothing when no host runs. */
export function followAddressFeeds (send: (message: ToHost) => void): AddressFeeds {
  const schemes = createSchemeClaimFeed({ claims: () => ADDRESSES.claimedSchemes(), send })
  ADDRESSES.onClaimsChanged(schemes.changed)
  let record: FoundSource | undefined
  const heard = new Set<() => void>()
  const found: FoundSource = { list: () => record?.list() ?? [], onChange: (listener) => { heard.add(listener); return () => { heard.delete(listener) } } }
  followNamePaths(NAME_ROUTER, send, found, FED_NAME_FORMS)
  onHostRoad((carried) => { send({ type: 'requests-carried', carried }) })
  onTunnelAnswered((route) => { send({ type: 'tunnel-answered', route }) })
  onTunnelForgotten((route) => { send({ type: 'tunnel-forgotten', route }) })
  return {
    protocolSchemes: () => schemes.entries(),
    namePaths: () => namePathsOf(NAME_ROUTER, found, FED_NAME_FORMS),
    requestsCarried: hostRoadCarried,
    tunnelsAnswered,
    followFound: (source = foundDomains()) => {
      if (source === undefined) return () => {}
      record = source
      const stop = source.onChange(() => { for (const listener of [...heard]) listener() })
      return () => {
        stop()
        record = undefined
      }
    }
  }
}
