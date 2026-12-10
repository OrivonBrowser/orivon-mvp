// Lends the node's page the ids of the sites whose lasting addresses a Delete asked an earlier version to remove and could not (`./keyed-principals-carry.ts` makes the offer), and records every id of the principals that made one. A private session moves nothing.
import { noteProblem } from '../../../main/diagnostics/problem-hook.js'
import { CARRY_AREA } from '../../../main/integration-host/carry-offer.js'
import { lendHostOffer } from '../../../main/integration-host/host-offer-hook.js'
import { hostIdOf } from '../../../main/integration-host/host-pool.js'
import { KEYED_NOT_MOVED_WORDS, keyedCarryOffer } from './keyed-principals-carry.js'

export interface LendKeyedCarry {
  readonly folder: string
  /** The principal of the node's page. */
  readonly principal: string
  /** Every id each principal has had, recorded for `host` and written down; throws when it cannot be. */
  readonly siteIdsOf: (principals: readonly string[], host: string) => readonly (readonly string[])[]
}

export function lendKeyedCarry ({ folder, principal, siteIdsOf }: LendKeyedCarry): void {
  // The ids are handed to the node's own host: a Delete of a site that ends one tells that page, so it lets go of the addresses it holds under it.
  const host = hostIdOf(principal)
  lendHostOffer(principal, keyedCarryOffer({
    folder, idsOf: (principals) => siteIdsOf(principals, host),
    say: (line) => { console.log(line) },
    refuse: (why) => { noteProblem({ area: CARRY_AREA, code: why, summary: KEYED_NOT_MOVED_WORDS }) }
  }))
}
