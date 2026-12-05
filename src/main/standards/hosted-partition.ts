// The stamp of the space the browser keeps for the site a hosted integration's call serves (`IntegrationCallContext.partition`). Only a call that serves a site's own request has one:
// the call the site made, and a call an integration made inside it through `use`, which carries the stamp of the site at the root of the chain (`CallContext.root`), never the
// integration's own and never none. A call the browser made for itself, or an integration made on its own behalf, has none, whoever it passes through. A call whose site the
// store cannot name a space for (a tab barred from its tunnel, code storage stopped or holding a generation this build cannot read) is refused `unavailable`, with the reason in the
// report: a space named without the store could be a retired one's. A write through a module that reaches a store of files is a keep: the stamp is asked for with `keeping`, so the browser
// records the principal before the stamp goes out and Delete finds it again; a read, and a write through any other module, are not. Plain TypeScript.

import { fail } from '../../broker/errors.js'
import { isStorageModule } from '../consent/code-grant-facts.js'
import { mirrorSiteOf } from '../route/cookie-mirror/mirror-site.js'
import { originOf, routeOriginOf } from './builtin-providers/environment.js'
import type { ServedParties } from './router-types.js'

/** What names a space in the profile of an origin: `BuiltinVerifier.verifierCodePartition`. */
export type PartitionStamp = (principal: string, origin?: string, webContentsId?: number, keeping?: boolean) => string

/** Whether a call may leave data under its site's space: a write through a module that reaches a store of files. One predicate, read by the browser's record of who kept (`verifierCodePartition`'s `keeping`) and by the sender's record of the stamps an integration may hold data under. */
export const keepsThrough = (call: { readonly code: string, readonly writes: boolean }): boolean => call.writes && isStorageModule(call.code)

const isBrowsers = (principal: string): boolean => principal.startsWith('internal:') || principal.startsWith('integration:')

/** The principal whose space `parties` serve: the caller of the chain's first call, or none when that is the browser or an integration. */
export function spaceOwnerOf (parties: ServedParties): string | undefined {
  const owner = parties.caller.startsWith('integration:') ? parties.root : parties.caller
  return owner === undefined || isBrowsers(owner) ? undefined : owner
}

/**
 * The top-level site whose space `parties` serve: the registrable domain of the site's origin (the whole host for an address Orivon serves), so a page's own subdomains are one site, and the
 * site itself for a principal that has no origin. Undefined for a call that serves no space. The sender counts the keeps of an integration for it (`../integration-host/forget-sender.ts`).
 */
export function hostedSiteOf (parties: ServedParties): string | undefined {
  const owner = spaceOwnerOf(parties)
  if (owner === undefined) return undefined
  const origin = originOf(owner)
  return (origin === undefined ? undefined : mirrorSiteOf(origin)) ?? owner
}

/** The most of a reason the report keeps. */
const REASON_CHARS = 200

/** The stamp of the space `parties` serve, undefined for a call with none; throws `unavailable` when `stamp` cannot name one, after `log` says why. */
export function hostedPartitionOf (stamp: PartitionStamp, log: (line: string) => void): (parties: ServedParties, call?: { readonly code: string, readonly writes: boolean }) => string | undefined {
  return (parties, call) => {
    const owner = spaceOwnerOf(parties)
    if (owner === undefined) return undefined
    try {
      // The route of a call inside a chain is the root's, as a read the root made would leave by: never the nearest integration's own site.
      return stamp(owner, owner === parties.caller ? routeOriginOf(parties) : originOf(owner), parties.sender, call !== undefined && keepsThrough(call))
    } catch (error) {
      log(`[hosted-partition] a call was refused: no space can be named for the site it serves (${(error instanceof Error ? error.message : String(error)).slice(0, REASON_CHARS)})`)
      throw fail('unavailable', 'the space of the site this call serves cannot be named')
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
