// The principal whose partition is the space a nested call keeps in: the space of the pair (the site at the root of a chain, the integration that made the call inside it). It is a principal
// like any integration of the site's origin, so the record of a keep, the walk of Delete over the site's principals (`CodePartitions.principalsOf`) and the retirement of a partition find it
// without a list of their own; it is made from the root's generation, so a Delete of the root names every pair anew even where nothing was kept, and from the retirements of the integration, so its removal names every pair it holds anew. Plain TypeScript.

import { createHash } from 'node:crypto'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import { isKeeper, originOfKeeper } from './code-partitions.js'

/** The hex digits of the hash a pair's declaration id carries: 160 bits, so two pairs never share an id. */
const ID_DIGITS = 40
/** What every pair's declaration id starts with. The principal grammar admits the underscore (`DECLARATION_ID`, `broker/policy/principal.ts`) and the manifest's grammar of an integration's `id` refuses it (`ID_PATTERN`, `loader/manifest/integration-values.ts`), so no manifest, whichever way it comes in and whatever length it allows, can declare an integration under a pair's id. */
const ID_PREFIX = 'p_'

/**
 * The principal of the space `through` keeps for `owner` (the principal at the root of the chain: a site, or an integration acting on its own behalf) while the owner's partition is at
 * `ownerGeneration`, and `through` has been retired `throughRetirements` times (`CodePartitions.retirementsOf`). It is the principal of an integration offered by the owner's origin, under a declaration id no one chooses: `ID_PREFIX` and the hash of the owner's generation, the retirements of `through`, the owner and `through`,
 * so it is never the owner's own principal, never another integration's pair, and never the same after the owner is deleted or `through` is removed: a reinstalled integration starts clean in every pair, as in its own space. That no one chooses it rests on the underscore alone: a manifest cannot spell it. Throws when no such principal can be named (an owner that
 * runs for no origin, or a name past what the host admits), so the call it serves is refused.
 */
export function nestedSpacePrincipal (owner: string, through: string, ownerGeneration: number, throughRetirements: number): string {
  const origin = originOfKeeper(owner)
  const id = `${ID_PREFIX}${createHash('sha256').update(`orivon-nested-space\0${String(ownerGeneration)}\0${String(throughRetirements)}\0${owner}\0${through}`).digest('hex').slice(0, ID_DIGITS)}`
  const principal = origin === undefined ? null : integrationPrincipal(origin, id)
  if (principal === null || !isKeeper(principal)) throw new Error('no space can be named for an integration inside this principal\'s call')
  return principal
}
