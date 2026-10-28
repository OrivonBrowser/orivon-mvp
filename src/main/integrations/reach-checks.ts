// The reach-class refusals: a type that has the network gets no code that reaches the person's keys or payments, and a type
// that holds keys or addresses gets no code that can carry data out.
import type { Integration } from '../../contracts/index.js'
import { egressKeys, notOrivonsCode, sendsOut } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { PlannedUse } from './planned-uses.js'
import { REACH_CLASS_BY_TYPE, SECRET_HOLDERS } from './reach-tables.js'

export function reachRefusals (declaration: Integration, uses: readonly PlannedUse[]): readonly Refusal[] {
  const { type } = declaration
  if (REACH_CLASS_BY_TYPE[type] === 'egress') return uses.filter((use) => use.reachesKeys).map((use) => egressKeys(type, use.code))
  if (!SECRET_HOLDERS.has(type)) return []
  return uses.flatMap((use): Refusal[] => {
    if (!use.official) return [notOrivonsCode(type, use.code)]
    return use.flags.map((flag) => sendsOut(type, use.code, flag))
  })
}
