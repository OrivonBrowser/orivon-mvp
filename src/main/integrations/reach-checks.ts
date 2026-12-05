// The reach-class refusals: an integration that can carry data out of the browser gets no code that reaches the person's keys or payments, a type
// that holds keys or addresses gets no code that can carry data out, and no type but those that act as a site does uses a code that reaches keys beside
// another that can carry data out.
// What can carry data out of the browser is what the declaration asks for: a member of `NETWORK_CAPABILITIES`, whose `net` holds the socket kinds of a type's own
// connections, so a type that declares none opens no connection of its own. It is also what a tab loads from the declaration, since a tab is a site with the network:
// the pages of a type of `TAB_PAGE_TYPES` and the answers it provides to a group for which `answerReachesTab` holds. What a code can carry out through the browser's own codes
// is the list of `CHANNEL_WORDS`. A declaration that opens no connection of its own and whose output no tab loads may use the wallet's codes, each use confirmed on a
// sheet as a site's is. A code the browser holds no definition of fails closed for the first two: what it reaches is not known.
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { NETWORK_CAPABILITIES } from '../../contracts/index.js'
import type { Integration } from '../../contracts/index.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { transportOf } from './account-checks.js'
import { egressKeys, notOrivonsCode, sendsOut, sendsOutBesideKeys, unknownReach } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { PlannedUse } from './planned-uses.js'
import { REACH_CLASS_BY_TYPE, SECRET_HOLDERS, TAB_PAGE_TYPES, answerReachesTab, listedChannels } from './reach-tables.js'

/** Whether the declaration asks for a way to carry data out: a network capability, the socket kinds of `net` among them. */
export function asksForNetwork (declaration: Integration): boolean {
  return NETWORK_CAPABILITIES.some((kind) => declaration.capabilities?.[kind] !== undefined)
}

/**
 * Whether a tab loads what the declaration puts out: its type serves pages (`TAB_PAGE_TYPES`), or it provides a group whose answer a tab loads
 * (`answerReachesTab`), read from the groups the code covers, so a profile that leaves the group out does not count. The pages and records of one that does
 * are the ones a site's page can carry out, so no capability it declares or leaves out changes it.
 */
export function reachesTab (declaration: Integration, view: Pick<StandardRegistryView, 'lookup' | 'groupsFor'>): boolean {
  if (TAB_PAGE_TYPES.has(declaration.type)) return true
  return providesOf(declaration).some((code) => {
    const module = view.lookup(code)
    return module !== null && view.groupsFor(code).some((group) => answerReachesTab(module, group))
  })
}

/**
 * The codes that can send data out, used beside a different code that reaches keys, addresses or payments. A use that is both (a storage plan's group of the
 * wallet's own code) is not beside itself: the person confirms each thing it signs. Read from `CHANNEL_WORDS`, so no code is named here, and for every type
 * the person is not asked about as they are about a site: what one use shows an integration, another may place on a network through the browser. A declaration that
 * asks for a network has no key use at all (`network`).
 */
function keysBesideDataOut (type: Integration['type'], uses: readonly PlannedUse[]): readonly Refusal[] {
  return uses.flatMap((use): Refusal[] => {
    const key = uses.find((other) => other.reachesKeys && other.code !== use.code)
    if (key === undefined) return []
    return listedChannels(moduleCodeOf(use.code) ?? use.code, use.groups).map((channel) => sendsOutBesideKeys(type, use.code, channel, key.code))
  })
}

export function reachRefusals (declaration: Integration, uses: readonly PlannedUse[], view: Pick<StandardRegistryView, 'lookup' | 'groupsFor'>): readonly Refusal[] {
  const { type } = declaration
  const declared = asksForNetwork(declaration)
  const networked = declared || reachesTab(declaration, view)
  const network = !networked ? [] : uses.filter((use) => use.reachesKeys || !use.defined).map((use) => use.defined ? egressKeys(type, use.code) : unknownReach(type, use.code))
  if (!SECRET_HOLDERS.has(type)) return [...network, ...(declared || REACH_CLASS_BY_TYPE[type] === 'open' ? [] : keysBesideDataOut(type, uses))]
  return [...network, ...uses.flatMap((use): Refusal[] => {
    if (!use.official) return [notOrivonsCode(type, use.code)]
    return use.flags.map((flag) => sendsOut(type, use.code, flag))
  })]
}

/** `reachRefusals` as an install asks it: an Account's transport, the one network code its keys are reached through, is left out of the uses it is held to. */
export function installReachRefusals (declaration: Integration, uses: readonly PlannedUse[], view: Pick<StandardRegistryView, 'lookup' | 'groupsFor'>): readonly Refusal[] {
  return reachRefusals(declaration, declaration.type === 'account' ? uses.filter((use) => use.code !== transportOf(declaration)) : uses, view)
}
