// Lends the node's page the names sites kept put again that an earlier version wrote in the profile (`./kept-names-carry.ts` makes the offer). The names are public, so nothing is sealed. A private session moves nothing.
import { noteProblem } from '../../../main/diagnostics/problem-hook.js'
import { CARRY_AREA } from '../../../main/integration-host/carry-offer.js'
import { lendHostOffer } from '../../../main/integration-host/host-offer-hook.js'
import { hostIdOf } from '../../../main/integration-host/host-pool.js'
import { KEPT_NAMES_NOT_MOVED_WORDS, keptNamesCarryOffer } from './kept-names-carry.js'
import type { KeptNamesOwners } from './kept-names-carry.js'

export interface LendKeptNamesCarry extends KeptNamesOwners {
  readonly folder: string
  /** The principal of the node's page. */
  readonly principal: string
}

export function lendKeptNamesCarry ({ folder, principal, principals, idOf, siteIdOf }: LendKeptNamesCarry): void {
  // The ids are handed to the node's own host: a Delete of a site that ends one tells that page, so it drops the names it holds under it.
  const host = hostIdOf(principal)
  lendHostOffer(principal, keptNamesCarryOffer({
    folder, principals, idOf, siteIdOf: (site) => siteIdOf(site, host),
    say: (line) => { console.log(line) },
    refuse: (why) => { noteProblem({ area: CARRY_AREA, code: why, summary: KEPT_NAMES_NOT_MOVED_WORDS }) }
  }))
}
