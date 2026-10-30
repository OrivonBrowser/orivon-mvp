// Whether adding a declaration closes a chain of integrations that need each other.
import type { Integration } from '../../contracts/index.js'
import { declarationNode, findCycleThrough, graphNodesOf } from '../../integrations/dependency-graph.js'
import type { GraphNode } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { satisfiesCode } from '../../broker/policy/standard-code.js'
import { ETH_READONLY_CODE } from '../../protocols/verifier-host/protocol.js'
import { cycle, servedFromItsOwnName } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'

export const registryIdOf = (origin: string, declaration: Integration): string => `${origin}#${declaration.id}`

/** The host of `origin` when a name of its kind is read through an Ethereum node, which is what a `.eth` name is. */
function ethereumNamed (origin: string): string | undefined {
  if (!URL.canParse(origin)) return undefined
  const { hostname } = new URL(origin)
  return hostname.endsWith('.eth') ? hostname : undefined
}

/**
 * The refusal when `declaration` answers the read-only Ethereum code and is offered from a name read through an Ethereum node: its
 * page could not be loaded before a node had read its own name, so it would be needed to start itself.
 */
function servedFromItself (declaration: Integration, origin: string): Refusal | null {
  if (declaration.type !== 'network-node' || !declaration.codes.some((code) => satisfiesCode(code, ETH_READONLY_CODE))) return null
  const host = ethereumNamed(origin)
  return host === undefined ? null : servedFromItsOwnName(declaration.name, host)
}

/**
 * The refusal when `declaration` is on a cycle with the registry's rows and `alongside`, the declarations installed in
 * the same step. A row of the same id is replaced by the declaration, not counted beside it. A cycle the registry
 * already holds without the declaration is not this install's to refuse. A node of Ethereum offered from a `.eth` name
 * is a cycle of its own.
 */
export function cycleRefusal (declaration: Integration, origin: string, entries: readonly IntegrationEntry[], alongside: readonly Integration[]): Refusal | null {
  const own = servedFromItself(declaration, origin)
  if (own !== null) return own
  const id = registryIdOf(origin, declaration)
  const together = [declaration, ...alongside.filter((other) => other.id !== declaration.id)]
  const names = new Map<string, string>(entries.map((entry) => [entry.id, entry.name]))
  for (const member of together) names.set(registryIdOf(origin, member), member.name)
  const replaced = new Set(together.map((member) => registryIdOf(origin, member)))
  const nodes: readonly GraphNode[] = [
    ...graphNodesOf(entries.filter((entry) => !replaced.has(entry.id))),
    ...together.map((member) => declarationNode(registryIdOf(origin, member), member))
  ]
  const found = findCycleThrough(nodes, id)
  return found === null ? null : cycle(found.map((member) => names.get(member) ?? member))
}
