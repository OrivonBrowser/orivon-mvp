// What the History page marks an address by: the schemes an installed protocol serves and the top-level domains a name resolver of the profile
// answers. Read from the registry's rows alone, by the rules the address table and the name router read them by, so the page marks exactly what the
// browser opens through an integration.
import { claimedSchemes } from '../../integrations/claimed-schemes.js'
import type { RevocationOf } from '../../integrations/claimed-schemes.js'
import { OTHER_NAMES_KEY } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { routableResolverRow } from './registry-store.js'

/** The address schemes and the top-level domains (`.eth`, as the resolver writes them) that an address may be marked by. */
export interface AddressBadges {
  readonly schemes: readonly string[]
  readonly domains: readonly string[]
}

/**
 * The schemes of the protocol rows that are on and not turned off, and the namespaces of the resolver rows the router takes (on or off: a name under a
 * namespace stays that namespace's whatever the switch says). The engine row of a group and the row of every other name answer no namespace of their own.
 */
export function addressBadgesOf (entries: readonly IntegrationEntry[], revocationOf: RevocationOf): AddressBadges {
  const rows = entries.filter((entry) => entry.placeholder !== true)
  const domains = new Set<string>()
  for (const entry of rows) {
    if (entry.type !== 'name-resolution' || entry.engine === true || entry.key === OTHER_NAMES_KEY) continue
    if (routableResolverRow(entry, revocationOf).routable) domains.add(entry.key)
  }
  return { schemes: claimedSchemes(rows, revocationOf).map((claim) => claim.scheme), domains: [...domains] }
}
