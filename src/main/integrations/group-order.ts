// The order the groups of a list stand in, once the registry has made them in the order its rows came.
import { OTHER_NAMES_KEY } from '../../integrations/registry-model.js'
import { NODE_KINDS } from '../../standards/module-format.js'
import type { PageGroup } from './page-rows.js'

/**
 * `groups` with the groups of network nodes put under their kinds, in the order of `NODE_KINDS` and, inside a kind, in
 * the order they had. Every other group keeps its place: a group of a network node takes the place of another one.
 * The rows keep the order of the groups as they were: only the lists of Nodes and of Name resolution read the groups' order.
 */
function underTheirKinds (groups: readonly PageGroup[]): PageGroup[] {
  const rank = (group: PageGroup): number => NODE_KINDS.indexOf(group.nodeKind ?? 'other')
  const sorted = groups.filter((group) => group.type === 'network-node').sort((a, b) => rank(a) - rank(b))
  let next = 0
  return groups.map((group) => group.type === 'network-node' ? sorted[next++] as PageGroup : group)
}

/**
 * `groups` with the group of "Every other name" after the groups of the other namespaces: it takes what none of them answers, so the page reads the namespaces in the order a name is
 * tried, whichever of the registry's rows stands first. The groups of every other type keep their places.
 */
function otherNamesLast (groups: readonly PageGroup[]): PageGroup[] {
  const at = groups.findIndex((group) => group.type === 'name-resolution' && group.key === OTHER_NAMES_KEY)
  const last = groups.reduce((found, group, index) => group.type === 'name-resolution' ? index : found, -1)
  if (at === -1 || at === last) return [...groups]
  return [...groups.slice(0, at), ...groups.slice(at + 1, last + 1), groups[at] as PageGroup, ...groups.slice(last + 1)]
}

/** The groups of a list as the page draws them: the nodes under their kinds, and "Every other name" after the namespaces. */
export const groupsInOrder = (groups: readonly PageGroup[]): PageGroup[] => underTheirKinds(otherNamesLast(groups))
