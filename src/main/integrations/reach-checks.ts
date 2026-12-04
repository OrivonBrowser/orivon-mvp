// The reach-class refusals: an integration that can carry data out of the browser gets no code that reaches the person's keys or payments, and a type
// that holds keys or addresses gets no code that can carry data out. What can carry data out is what the declaration asks for: a member of
// `NETWORK_CAPABILITIES`, or the type's own connections, which only an empty `net` gives up. A declaration that opens no connection of its own (an
// EthFS node reads Ethereum through the person's nodes) may use the wallet's codes, each use confirmed on a sheet as a site's is. A code the browser
// holds no definition of fails closed for both: what it reaches is not known.
import { NETWORK_CAPABILITIES } from '../../contracts/index.js'
import type { Integration } from '../../contracts/index.js'
import { declaredNet, reachOf } from '../../standards/net-need.js'
import { transportOf } from './account-checks.js'
import { egressKeys, notOrivonsCode, sendsOut, unknownReach } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { PlannedUse } from './planned-uses.js'
import { REACH_CLASS_BY_TYPE, SECRET_HOLDERS } from './reach-tables.js'

/** Whether the declaration asks for a way to carry data out: a network capability, or the connections of a type that has them and does not give them up with an empty `net`. */
export function asksForNetwork (declaration: Integration): boolean {
  if (NETWORK_CAPABILITIES.some((kind) => declaration.capabilities?.[kind] !== undefined)) return true
  return REACH_CLASS_BY_TYPE[declaration.type] === 'egress' && reachOf(declaredNet(declaration)) !== 'none'
}

export function reachRefusals (declaration: Integration, uses: readonly PlannedUse[]): readonly Refusal[] {
  const { type } = declaration
  const network = !asksForNetwork(declaration) ? [] : uses.filter((use) => use.reachesKeys || !use.defined).map((use) => use.defined ? egressKeys(type, use.code) : unknownReach(type, use.code))
  if (!SECRET_HOLDERS.has(type)) return network
  return [...network, ...uses.flatMap((use): Refusal[] => {
    if (!use.official) return [notOrivonsCode(type, use.code)]
    return use.flags.map((flag) => sendsOut(type, use.code, flag))
  })]
}

/** `reachRefusals` as an install asks it: an Account's transport, the one network code its keys are reached through, is left out of the uses it is held to. */
export function installReachRefusals (declaration: Integration, uses: readonly PlannedUse[]): readonly Refusal[] {
  return reachRefusals(declaration, declaration.type === 'account' ? uses.filter((use) => use.code !== transportOf(declaration)) : uses)
}
