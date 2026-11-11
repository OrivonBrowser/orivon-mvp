// The reach-class refusals: a type that has the network gets no code that reaches the person's keys or payments, and a type
// that holds keys or addresses gets no code that can carry data out. A code the browser holds no definition of fails
// closed for both: what it reaches is not known.
import type { Integration } from '../../contracts/index.js'
import { transportOf } from './account-checks.js'
import { egressKeys, notOrivonsCode, sendsOut, unknownReach } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { PlannedUse } from './planned-uses.js'
import { REACH_CLASS_BY_TYPE, SECRET_HOLDERS } from './reach-tables.js'

export function reachRefusals (declaration: Integration, uses: readonly PlannedUse[]): readonly Refusal[] {
  const { type } = declaration
  if (REACH_CLASS_BY_TYPE[type] === 'egress') {
    return uses.filter((use) => use.reachesKeys || !use.defined).map((use) => use.defined ? egressKeys(type, use.code) : unknownReach(type, use.code))
  }
  if (!SECRET_HOLDERS.has(type)) return []
  return uses.flatMap((use): Refusal[] => {
    if (!use.official) return [notOrivonsCode(type, use.code)]
    return use.flags.map((flag) => sendsOut(type, use.code, flag))
  })
}

/** `reachRefusals` as an install asks it: an Account's transport, the one network code its keys are reached through, is left out of the uses it is held to. */
export function installReachRefusals (declaration: Integration, uses: readonly PlannedUse[]): readonly Refusal[] {
  return reachRefusals(declaration, declaration.type === 'account' ? uses.filter((use) => use.code !== transportOf(declaration)) : uses)
}
