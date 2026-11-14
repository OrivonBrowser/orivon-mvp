// What the verifier host is told of the address table and the name router: the address schemes integrations claim, and the paths of the top-level
// domains, each in the config of a host that starts and in a message at every change while one runs.

import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { NamePaths, ToHost } from '../../protocols/verifier-host/protocol.js'
import { followNamePaths, namePathsOf } from './name-paths.js'
import { createSchemeClaimFeed } from './scheme-claims.js'

/** What a host that starts is given. */
export interface AddressFeeds {
  readonly protocolSchemes: () => readonly SchemeClaim[]
  readonly namePaths: () => NamePaths
}

/** Starts telling the running host at every change of the address table's scheme claims and of the name router. `send` says nothing when no host runs. */
export function followAddressFeeds (send: (message: ToHost) => void): AddressFeeds {
  const schemes = createSchemeClaimFeed({ claims: () => BUILTIN_ADDRESSES.claimedSchemes(), send })
  BUILTIN_ADDRESSES.onClaimsChanged(schemes.changed)
  followNamePaths(NAME_ROUTER, send)
  return { protocolSchemes: () => schemes.entries(), namePaths: () => namePathsOf(NAME_ROUTER) }
}
