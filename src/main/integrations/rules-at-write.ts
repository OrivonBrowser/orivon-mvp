// What an install and an update judge again as they write what the person answered: the reach rules over the standards the browser holds at that moment, not
// those it held when the plan was read. A standard installed or replaced while the question was open can make a rule refuse a use the plan allowed, and no pass
// follows the write until the next change of a standard or the next start, so a group the rules refuse would be live in between. The verdict is the one the plan
// and `rules-at-start.ts` ask (`installReachRefusals`): nothing here reads an id or a code.
import type { Integration, StandardCode } from '../../contracts/index.js'
import type { Refusal } from './install-refusals.js'
import { plannedUses } from './planned-uses.js'
import type { StandardsRead } from './planned-uses.js'
import { installReachRefusals, installReachVerdicts } from './reach-checks.js'

/** What the rules refuse `declaration` now, each in its own words; none when every use it names is still allowed. */
export function refusedNow (declaration: Integration, standards: StandardsRead): readonly Refusal[] {
  return installReachRefusals(declaration, plannedUses(declaration, standards), standards.view)
}

/**
 * The codes of the uses the rules refuse `declaration` now, of the codes the browser holds a definition of (a code with none has no group to hold, and is judged by nothing until it has one):
 * what a put-back of an earlier declaration's grants leaves out, because the rules of the moment decide what may be given back, never the ones it was given under.
 */
export function refusedCodesNow (declaration: Integration, standards: StandardsRead): ReadonlySet<StandardCode> {
  const planned = plannedUses(declaration, standards)
  return new Set(installReachVerdicts(declaration, planned, standards.view).map((verdict) => verdict.code).filter((code) => planned.find((use) => use.code === code)?.defined === true))
}
