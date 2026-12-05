// The stamp of the space the browser keeps for a hosted integration's call (`IntegrationCallContext.partition`). Which space it is comes from the chain of the call and from nothing else:
// - a call a site made keeps in the site's own space;
// - a call an integration made on its own behalf keeps in that integration's own space;
// - a call an integration made inside a chain keeps in a space of its own for the pair of the principal at the root of the chain (the site, or the integration acting for itself) and the
//   integration that made it: never the root's own space, never another integration's, and retired with the root by its Delete;
// - a call the browser made for itself keeps in none, whoever it passes through.
// A call whose space the store cannot name (a tab barred from its tunnel, code storage stopped or holding a generation this build cannot read) is refused `unavailable`, with the reason in the
// report: a space named without the store could be a retired one's. Plain TypeScript.

import { fail } from '../../broker/errors.js'
import type { VerifierRequests } from '../verifier/verifier-requests.js'
import { originOf, routeOriginOf } from './builtin-providers/environment.js'
import type { ServedParties } from './router-types.js'

/** What names a space in the profile of an origin: `BuiltinVerifier.verifierCodePartition`. Its one argument holds `keeping`, so a lambda that asks for the stamp cannot leave the keep unrecorded. */
export type PartitionStamp = VerifierRequests['verifierCodePartition']

const isInternal = (principal: string): boolean => principal.startsWith('internal:')

/** Whose space a call keeps in: the principal it is, and the integration that made the call inside that principal's chain when it is a pair's. */
export interface SpaceOwner {
  readonly principal: string
  readonly through?: string
}

/** The space `parties` keep in, or none for a call the browser made for itself, whoever it passes through, and for a chain that began at no principal with an origin. */
export function spaceOwnerOf (parties: ServedParties): SpaceOwner | undefined {
  const { caller, root } = parties
  if (isInternal(caller)) return undefined
  if (!caller.startsWith('integration:') || root === undefined || root === caller) return { principal: caller }
  return isInternal(root) ? undefined : { principal: root, through: caller }
}

/** The most of a reason the report keeps. */
const REASON_CHARS = 200

/**
 * The stamp of the space `parties` serve, undefined for a call with none; throws `unavailable` when `stamp` cannot name one, after `log` says why. `keeping` says whether the call writes through a
 * module that reaches a store of files: the stamp records the keep before it hands the name out.
 */
export function hostedPartitionOf (stamp: PartitionStamp, log: (line: string) => void): (parties: ServedParties, keeping: boolean) => string | undefined {
  return (parties, keeping) => {
    const owner = spaceOwnerOf(parties)
    if (owner === undefined) return undefined
    try {
      // The route of a call inside a chain is the root's, as a read the root made would leave by: never the nearest integration's own site.
      return stamp({ ...owner, origin: owner.principal === parties.caller ? routeOriginOf(parties) : originOf(owner.principal), webContentsId: parties.sender, keeping })
    } catch (error) {
      log(`[hosted-partition] a call was refused: no space can be named for the call it serves (${(error instanceof Error ? error.message : String(error)).slice(0, REASON_CHARS)})`)
      throw fail('unavailable', 'the space this call is kept in cannot be named')
    }
  }
}
