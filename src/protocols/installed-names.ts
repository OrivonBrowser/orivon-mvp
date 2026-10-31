// The protocol that serves the namespaces installed resolvers claim, built from a list a person's files can hold anything in.

import { BUILTIN_PROTOCOLS } from './builtin.js'
import { defineProtocol, describeProtocol } from './protocol.js'
import type { Protocol, ProtocolDescriptor } from './protocol.js'

export const INSTALLED_NAMES_ID = 'installed-names'

/** The top-level domain a namespace such as `.sol` names, or undefined for text that is not one. */
function domainOf (namespace: string): string | undefined {
  return typeof namespace === 'string' && namespace.startsWith('.') ? namespace.slice(1) : undefined
}

/**
 * The descriptor of the namespaces in `namespaces` that no built-in protocol declares and that a protocol may serve; each
 * entry that `describeProtocol` would refuse (reserved, malformed, all digits) is left out by itself, never the list. Undefined
 * when nothing is left. The caller has already removed what the registry of integrations reserves beyond that.
 */
export function installedNamesDescriptor (namespaces: readonly string[], builtins: readonly ProtocolDescriptor[] = BUILTIN_PROTOCOLS): ProtocolDescriptor | undefined {
  const declared = new Set(builtins.flatMap((descriptor) => descriptor.topLevelDomains))
  const kept = new Set<string>()
  for (const namespace of namespaces) {
    const domain = domainOf(namespace)
    if (domain === undefined || declared.has(domain)) continue
    try {
      describeProtocol({ id: INSTALLED_NAMES_ID, schemes: [], topLevelDomains: [domain] })
      kept.add(domain)
    } catch {
      continue
    }
  }
  return kept.size === 0 ? undefined : describeProtocol({ id: INSTALLED_NAMES_ID, schemes: [], topLevelDomains: [...kept] })
}

/**
 * `protocols` and the protocol that serves `namespaces`, built from the same list main learned at launch, so that a host
 * reads a name of an installed namespace as main routes it. The protocol has no resolver of its own: the registry answers
 * such a name as one nothing resolves until a resolver is attached to it.
 */
export function withInstalledNames (protocols: readonly Protocol[], namespaces: readonly string[] | undefined): readonly Protocol[] {
  const descriptor = installedNamesDescriptor(namespaces ?? [], protocols.map((protocol) => protocol.descriptor))
  return descriptor === undefined ? protocols : [...protocols, defineProtocol(descriptor, {})]
}
