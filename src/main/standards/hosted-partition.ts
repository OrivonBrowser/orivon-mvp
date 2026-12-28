// The stamp of the space the browser keeps for a hosted integration's call (`IntegrationCallContext.partition`). Which space it is comes from the chain of the call and from nothing else:
// - a call a site made keeps in the site's own space;
// - a call an integration made on its own behalf keeps in that integration's own space;
// - a call an integration made inside a chain keeps in a space of its own for the pair of the principal at the root of the chain (the site, or the integration acting for itself) and the
//   integration that made it: never the root's own space, never another integration's, and retired with the root by its Delete;
// - a call the browser made for itself keeps in none, whoever it passes through.
// A call whose space the store cannot name (a tab barred from its tunnel, code storage stopped or holding a generation this build cannot read) is refused `unavailable`, with the reason in the
// report: a space named without the store could be a retired one's. A write through a module that reaches a store of files is a keep: the stamp is asked for with `keeping`, so the browser
// records the principal before the stamp goes out and Delete finds it again; a read, and a write through any other module, are not. Plain TypeScript.

import { fail } from '../../broker/errors.js'
import { principalKind } from '../../broker/policy/principal.js'
import type { VerifierRequests } from '../verifier/verifier-requests.js'
import { isStorageModule } from '../../standards/storage-modules.js'
import { mirrorSiteOf } from '../route/cookie-mirror/mirror-site.js'
import { originOf, routeOriginOf } from './builtin-providers/environment.js'
import type { ServedParties } from './router-types.js'

/** What names a space in the profile of an origin: `BuiltinVerifier.verifierCodePartition`. Its one argument holds `keeping`, so a lambda that asks for the stamp cannot leave the keep unrecorded. */
export type PartitionStamp = VerifierRequests['verifierCodePartition']

/** What names the id of a site in the profile of an origin: `verifierSiteId`, which names it and records it for the host it is handed to. */
export interface SiteIdAsk {
  readonly principal: string
  readonly through?: string
  readonly origin?: string | undefined
  readonly webContentsId?: number | undefined
}
export type SiteIdHand = (space: SiteIdAsk, host: string) => string

/** Whether a call may leave data under its site's space: a write through a module that reaches a store of files. One predicate, read by the browser's record of who kept (`verifierCodePartition`'s `keeping`) and by the sender's record of the stamps an integration may hold data under. */
export const keepsThrough = (call: { readonly code: string, readonly writes: boolean }): boolean => call.writes && isStorageModule(call.code)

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

/**
 * The top-level site whose space `parties` serve: the registrable domain of the site's origin (the whole host for an address Orivon serves), so a page's own subdomains are one site, and the
 * site itself for a principal that has no origin. Undefined for a call that serves no space. The sender counts the keeps of an integration for it (`../integration-host/forget-sender.ts`).
 */
export function hostedSiteOf (parties: ServedParties): string | undefined {
  const owner = spaceOwnerOf(parties)
  if (owner === undefined) return undefined
  const origin = originOf(owner.principal)
  return (origin === undefined ? undefined : mirrorSiteOf(origin)) ?? owner.principal
}

/** The most of a reason the report keeps. */
const REASON_CHARS = 200

/**
 * The stamp of the space `parties` serve, undefined for a call with none; throws `unavailable` when `stamp` cannot name one, after `log` says why. A `call` that writes through a module that reaches a
 * store of files (`keepsThrough`) is a keep: the stamp records it before it hands the name out.
 */
export function hostedPartitionOf (stamp: PartitionStamp, log: (line: string) => void): (parties: ServedParties, call?: { readonly code: string, readonly writes: boolean }) => string | undefined {
  return (parties, call) => {
    const owner = spaceOwnerOf(parties)
    if (owner === undefined) return undefined
    try {
      // The route of a call inside a chain is the root's, as a read the root made would leave by: never the nearest integration's own site.
      return stamp({ ...owner, origin: owner.principal === parties.caller ? routeOriginOf(parties) : originOf(owner.principal), webContentsId: parties.sender, keeping: call !== undefined && keepsThrough(call) })
    } catch (error) {
      log(`[hosted-partition] a call was refused: no space can be named for the call it serves (${(error instanceof Error ? error.message : String(error)).slice(0, REASON_CHARS)})`)
      throw fail('unavailable', 'the space this call is kept in cannot be named')
    }
  }
}

/**
 * The stamp of a call's space, refused `unavailable` while some integration has still to be told it is retired: a site at an origin whose generation record was let go is never handed the
 * name of a space an integration may still hold the files of, so what an earlier site kept there is never the next one's.
 */
export function unowedPartitionOf (partitionOf: (parties: ServedParties, call: { readonly code: string, readonly writes: boolean }) => string | undefined, owes: (space: string) => boolean, log: (line: string) => void): (parties: ServedParties, call: { readonly code: string, readonly writes: boolean }) => string | undefined {
  return (parties, call) => {
    const space = partitionOf(parties, call)
    if (space !== undefined && owes(space)) {
      log('[hosted-partition] a call was refused: the space of its site is one an integration has still to be told is retired')
      throw fail('unavailable', 'the space of the site this call serves is still being let go of')
    }
    return space
  }
}

/**
 * Whose id a call is handed (`IntegrationCallContext.siteId`): a site's own call, its own; a call an integration made inside a site's chain, the pair's of the site at the root and that integration, never the
 * root's own; an integration's own call, the integration's own, which no site's Delete ends. None for a call the browser made for itself, for a chain that began at another integration or at the browser, and for a
 * principal that is no site or integration.
 */
export function siteIdOwnerOf (parties: ServedParties): SpaceOwner | undefined {
  const { caller, root } = parties
  const kind = principalKind(caller)
  if (kind === 'site') return { principal: caller }
  if (kind !== 'integration') return undefined
  if (root === undefined || root === caller) return { principal: caller }
  return principalKind(root) === 'site' ? { principal: root, through: caller } : undefined
}

/**
 * The id of the site `parties` serve, named and recorded for `host`; undefined for a call that serves none, whatever its code and group; throws `unavailable` when `hand` cannot name one, after `log` says why.
 * Nothing has been sent when it throws, so the router walks on.
 */
export function hostedSiteIdOf (hand: SiteIdHand, log: (line: string) => void): (parties: ServedParties, host: string) => string | undefined {
  return (parties, host) => {
    const owner = siteIdOwnerOf(parties)
    if (owner === undefined) return undefined
    try {
      // The route of a call inside a chain is the root's, as for the stamp of its space.
      return hand({ ...owner, origin: owner.principal === parties.caller ? routeOriginOf(parties) : originOf(owner.principal), webContentsId: parties.sender }, host)
    } catch (error) {
      log(`[hosted-partition] a call was refused: no id can be named for the site it serves (${(error instanceof Error ? error.message : String(error)).slice(0, REASON_CHARS)})`)
      throw fail('unavailable', 'the id of the site this call serves cannot be named')
    }
  }
}
