// Whether adding a declaration closes a chain of integrations that need each other.
import type { Integration, StandardCode } from '../../contracts/index.js'
import { declarationNode, entryUses, findCycleThrough, graphNodesOf, providesOf, usesOf } from '../../integrations/dependency-graph.js'
import type { GraphNode } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { satisfiesCode } from '../../broker/policy/standard-code.js'
import { cycle, servedFromItsOwnName } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'

export const registryIdOf = (origin: string, declaration: Integration): string => `${origin}#${declaration.id}`

/** The host of `origin` and the namespace its last label makes (`.eth` for `vitalik.eth`), when the page is served under a name; undefined for any other origin. */
function namedAfter (origin: string): { readonly host: string, readonly namespace: string } | undefined {
  if (!URL.canParse(origin)) return undefined
  const { protocol, hostname } = new URL(origin)
  if (protocol !== 'https:' && protocol !== 'http:') return undefined
  const at = hostname.lastIndexOf('.')
  return at < 0 ? undefined : { host: hostname, namespace: hostname.slice(at).toLowerCase() }
}

/** The name and the codes a resolver of `namespace` cannot do without: a row of the registry, or a declaration installed in the same step. */
interface Resolver {
  readonly name: string
  readonly needs: readonly StandardCode[]
}

function resolversOf (namespace: string, entries: readonly IntegrationEntry[], replaced: ReadonlySet<string>, together: readonly { readonly name: string, readonly declaration: Integration }[]): readonly Resolver[] {
  const rows = entries.filter((entry) => entry.type === 'name-resolution' && entry.key.toLowerCase() === namespace && !replaced.has(entry.id))
    .map((entry): Resolver => ({ name: entry.name, needs: entryUses(entry).filter((use) => use.optional !== true).map((use) => use.code) }))
  const declared = together.filter(({ declaration }) => declaration.type === 'name-resolution' && declaration.namespaces.some((named) => named.toLowerCase() === namespace))
    .map(({ name, declaration }): Resolver => ({ name, needs: usesOf(declaration).filter((use) => use.optional !== true).map((use) => use.code) }))
  return [...rows, ...declared]
}

/**
 * The refusal when `declaration` answers a code that a resolver of the namespace its page's name belongs to cannot do without: the page could not be loaded before
 * that resolver had read its own name, so the integration would be needed to start itself. The resolvers are read from the registry's rows and from what is installed
 * in the same step, by the codes they use; no row, namespace or code is known here by name. A code that the copy installed from the same page answers already is not
 * counted: that copy runs from the files the browser keeps, and its newer version takes their place, so no name is read to start it.
 */
function servedFromItself (declaration: Integration, origin: string, entries: readonly IntegrationEntry[], replaced: ReadonlySet<string>, together: readonly { readonly name: string, readonly declaration: Integration }[]): Refusal | null {
  const id = registryIdOf(origin, declaration)
  const held = entries.flatMap((entry) => !entry.builtIn && entry.id === id && entry.declaration !== undefined ? providesOf(entry.declaration) : [])
  const provided = providesOf(declaration).filter((code) => !held.includes(code))
  const named = namedAfter(origin)
  if (provided.length === 0 || named === undefined) return null
  const reader = resolversOf(named.namespace, entries, replaced, together).find((resolver) => resolver.needs.some((needed) => provided.some((code) => satisfiesCode(code, needed))))
  return reader === undefined ? null : servedFromItsOwnName(declaration.name, named.host, reader.name)
}

/**
 * The refusal when `declaration` is on a cycle with the registry's rows and `alongside`, the declarations installed in
 * the same step. A row of the same id is replaced by the declaration, not counted beside it. A cycle the registry
 * already holds without the declaration is not this install's to refuse. An integration that answers a code the resolver of
 * its page's own name needs is a cycle of its own.
 */
export function cycleRefusal (declaration: Integration, origin: string, entries: readonly IntegrationEntry[], alongside: readonly Integration[]): Refusal | null {
  const id = registryIdOf(origin, declaration)
  const together = [declaration, ...alongside.filter((other) => other.id !== declaration.id)]
  const replaced = new Set(together.map((member) => registryIdOf(origin, member)))
  const own = servedFromItself(declaration, origin, entries, replaced, together.filter((member) => member !== declaration).map((member) => ({ name: member.name, declaration: member })))
  if (own !== null) return own
  const names = new Map<string, string>(entries.map((entry) => [entry.id, entry.name]))
  for (const member of together) names.set(registryIdOf(origin, member), member.name)
  const nodes: readonly GraphNode[] = [
    ...graphNodesOf(entries.filter((entry) => !replaced.has(entry.id))),
    ...together.map((member) => declarationNode(registryIdOf(origin, member), member))
  ]
  const found = findCycleThrough(nodes, id)
  return found === null ? null : cycle(found.map((member) => names.get(member) ?? member))
}
