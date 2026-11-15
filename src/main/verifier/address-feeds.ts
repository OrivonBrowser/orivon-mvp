// What the verifier host is told of the address table, the name router and its own road: the address schemes integrations claim, the paths of the top-level
// domains, and whether its requests leave by a front that decides a name on the integration path, each in the config of a host that starts and in a message at
// every change while one runs.

import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import { hostRoadCarried, onHostRoad } from '../route/host-road.js'
import type { NamePaths, ToHost } from '../../protocols/verifier-host/protocol.js'
import { followNamePaths, namePathsOf } from './name-paths.js'
import { createSchemeClaimFeed } from './scheme-claims.js'

/** What a host that starts is given. */
export interface AddressFeeds {
  readonly protocolSchemes: () => readonly SchemeClaim[]
  readonly namePaths: () => NamePaths
  readonly requestsCarried: () => boolean
}

/** Starts telling the running host at every change of the address table's scheme claims, of the name router and of the road of its requests. `send` says nothing when no host runs. */
export function followAddressFeeds (send: (message: ToHost) => void): AddressFeeds {
  const schemes = createSchemeClaimFeed({ claims: () => BUILTIN_ADDRESSES.claimedSchemes(), send })
  BUILTIN_ADDRESSES.onClaimsChanged(schemes.changed)
  followNamePaths(NAME_ROUTER, send)
  onHostRoad((carried) => { send({ type: 'requests-carried', carried }) })
  return { protocolSchemes: () => schemes.entries(), namePaths: () => namePathsOf(NAME_ROUTER), requestsCarried: hostRoadCarried }
}
