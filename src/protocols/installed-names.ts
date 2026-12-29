// The check of a namespace an installed resolver claims, against the grammar a protocol's top-level domains follow: a list a person's files can hold anything in.

import { describeProtocol } from './protocol.js'
import type { ProtocolDescriptor } from './protocol.js'

export const INSTALLED_NAMES_ID = 'installed-names'

/** The top-level domain a namespace such as `.sol` names, or undefined for text that is not one. */
function domainOf (namespace: string): string | undefined {
  return typeof namespace === 'string' && namespace.startsWith('.') ? namespace.slice(1) : undefined
}

/**
 * The descriptor of the namespaces in `namespaces` that a protocol may serve, each held by a claim of the registry of integrations; each
 * entry that `describeProtocol` would refuse (reserved, malformed, all digits) is left out by itself, never the list. Undefined
 * when nothing is left. The caller has already removed what the registry reserves beyond that.
 */
export function installedNamesDescriptor (namespaces: readonly string[]): ProtocolDescriptor | undefined {
  const kept = new Set<string>()
  for (const namespace of namespaces) {
    const domain = domainOf(namespace)
    if (domain === undefined) continue
    try {
      describeProtocol({ id: INSTALLED_NAMES_ID, schemes: [], topLevelDomains: [domain] })
      kept.add(domain)
    } catch {
      continue
    }
  }
  return kept.size === 0 ? undefined : describeProtocol({ id: INSTALLED_NAMES_ID, schemes: [], topLevelDomains: [...kept] })
}
