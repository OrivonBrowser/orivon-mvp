// Whether adding a declaration closes a chain of integrations that need each other.
import type { Integration } from '../../contracts/index.js'
import { declarationNode, findCycle, graphNodesOf } from '../../integrations/dependency-graph.js'
import type { GraphNode } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { cycle } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'

export const registryIdOf = (origin: string, declaration: Integration): string => `${origin}#${declaration.id}`

/**
 * The refusal when `declaration` is on a cycle with the registry's rows and `alongside`, the declarations installed in
 * the same step. A row of the same id is replaced by the declaration, not counted beside it. A cycle the registry
 * already holds without the declaration is not this install's to refuse.
 */
export function cycleRefusal (declaration: Integration, origin: string, entries: readonly IntegrationEntry[], alongside: readonly Integration[]): Refusal | null {
  const id = registryIdOf(origin, declaration)
  const together = [declaration, ...alongside.filter((other) => other.id !== declaration.id)]
  const names = new Map<string, string>(entries.map((entry) => [entry.id, entry.name]))
  for (const member of together) names.set(registryIdOf(origin, member), member.name)
  const replaced = new Set(together.map((member) => registryIdOf(origin, member)))
  let nodes: readonly GraphNode[] = [
    ...graphNodesOf(entries.filter((entry) => !replaced.has(entry.id))),
    ...together.map((member) => declarationNode(registryIdOf(origin, member), member))
  ]
  for (let found = findCycle(nodes); found !== null; found = findCycle(nodes)) {
    if (found.includes(id)) return cycle(found.map((member) => names.get(member) ?? member))
    nodes = nodes.filter((node) => !found.includes(node.id))
  }
  return null
}
