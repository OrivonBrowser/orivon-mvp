// What an install, an update and a start judge again over the standards the browser holds at that moment, not those it held when the plan was read. A standard installed or replaced while
// the question was open can make a rule refuse a use the plan allowed, and no pass follows the write until the next change of a standard or the next start, so a group the rules refuse
// would be live in between. The verdict is the one the plan asks (`judgeUses` over `installReachRefusals`): an optional use a rule leaves off is no refusal, here as in the plan, so one
// left off at install is not refused again at the write, and the same uses are taken from an installed integration at a start, at an update and at its undo. Nothing here reads an id or a code.
import type { Integration, StandardCode } from '../../contracts/index.js'
import { judgeUses } from './left-off-uses.js'
import type { JudgedUses, LeftOffUse } from './left-off-uses.js'
import type { Refusal } from './install-refusals.js'
import { plannedUses } from './planned-uses.js'
import type { PlannedUse, StandardsRead } from './planned-uses.js'
import { installReachRefusals, installReachVerdicts } from './reach-checks.js'
import type { ReachView } from './reach-checks.js'

/** `uses` of `declaration` judged as an install judges them: the optional ones a rule leaves off, and what refuses the integration whole. */
function judgedOver (declaration: Integration, uses: readonly PlannedUse[], view: ReachView): JudgedUses {
  return judgeUses(declaration, uses, (considered) => installReachRefusals(declaration, considered, view))
}

/**
 * What the rules refuse `declaration` now, each in its own words; none when every use it names is still allowed or is optional and left off. `leftOff` is what the plan left off: a use a rule leaves off now
 * that the plan kept is refused with every refusal of the declaration, since the answer the person gave offers it.
 */
export function refusedNow (declaration: Integration, standards: StandardsRead, leftOff: readonly LeftOffUse[] = []): readonly Refusal[] {
  const planned = plannedUses(declaration, standards)
  const judged = judgedOver(declaration, planned, standards.view)
  if (judged.refusals.length > 0) return judged.refusals
  return judged.leftOff.some((now) => !leftOff.some((then) => then.code === now.code)) ? installReachRefusals(declaration, planned, standards.view) : []
}

/**
 * The uses of `planned` the rules take from an installed `declaration` now, of the codes the browser holds a definition of (a code with none has no group to hold, and is judged by nothing until it has one): the
 * optional uses an install would leave off, or, when it would refuse the integration whole, the use each refusal is about. What a start takes away, and what a put-back of an earlier declaration's grants
 * leaves out, because the rules of the moment decide what may be given back, never the ones it was given under.
 */
export function takenNow (declaration: Integration, planned: readonly PlannedUse[], view: ReachView): readonly PlannedUse[] {
  const judged = judgedOver(declaration, planned, view)
  const codes = judged.refusals.length === 0 ? judged.leftOff.map((left) => left.code) : installReachVerdicts(declaration, planned, view).map((verdict) => verdict.code)
  return [...new Set(codes)].flatMap((code) => {
    const use = planned.find((each) => each.code === code)
    return use?.defined === true ? [use] : []
  })
}

/** The codes of `takenNow`, over the declaration as the browser holds the standards now. */
export function refusedCodesNow (declaration: Integration, standards: StandardsRead): ReadonlySet<StandardCode> {
  return new Set(takenNow(declaration, plannedUses(declaration, standards), standards.view).map((use) => use.code))
}
