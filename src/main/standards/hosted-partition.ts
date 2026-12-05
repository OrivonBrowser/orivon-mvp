// The stamp of the space the browser keeps for the site a hosted integration's call serves (`IntegrationCallContext.partition`). Only a call that serves a site's own request has one:
// the call the site made, and a call an integration made inside it through `use`, which carries the stamp of the site at the root of the chain (`CallContext.root`), never the
// integration's own and never none. A call the browser made for itself, or an integration made on its own behalf, has none, whoever it passes through. Plain TypeScript.

import { originOf, routeOriginOf } from './builtin-providers/environment.js'
import type { ServedParties } from './router-types.js'

/** What names a space in the profile of an origin: `BuiltinVerifier.verifierCodePartition`. */
export type PartitionStamp = (principal: string, origin?: string, webContentsId?: number) => string

const isBrowsers = (principal: string): boolean => principal.startsWith('internal:') || principal.startsWith('integration:')

/** The principal whose space `parties` serve: the caller of the chain's first call, or none when that is the browser or an integration. */
export function spaceOwnerOf (parties: ServedParties): string | undefined {
  const owner = parties.caller.startsWith('integration:') ? parties.root : parties.caller
  return owner === undefined || isBrowsers(owner) ? undefined : owner
}

/** The stamp of the space `parties` serve, or undefined for a call with none. */
export function hostedPartitionOf (stamp: PartitionStamp): (parties: ServedParties) => string | undefined {
  return (parties) => {
    const owner = spaceOwnerOf(parties)
    if (owner === undefined) return undefined
    // The route of a call inside a chain is the root's, as a read the root made would leave by: never the nearest integration's own site.
    return stamp(owner, owner === parties.caller ? routeOriginOf(parties) : originOf(owner), parties.sender)
  }
}
