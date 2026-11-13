// The contracts name resolvers have declared, as the claims a new declaration may not repeat: one integration answers for a contract.
import type { Integration } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { ClaimedContract } from '../../wallet/eth/name-call-check.js'

/** The contracts one declaration lists, each claimed by the integration's name; none for a declaration that lists none. */
export function claimsOf (declaration: Integration): readonly ClaimedContract[] {
  if (declaration.type !== 'name-resolution') return []
  return (declaration.contracts ?? []).map((contract) => ({ chainId: contract.chainId, address: contract.address, by: declaration.name }))
}

/**
 * What the installed integrations claim, once each. An integration whose id is in `replaced` is left out: a declaration that is being
 * installed or updated stands in place of the one the registry holds, and answers for its own claims.
 */
export function installedClaims (entries: readonly IntegrationEntry[], replaced: ReadonlySet<string>): readonly ClaimedContract[] {
  const seen = new Set<string>()
  return entries.flatMap((entry) => {
    if (entry.builtIn || entry.declaration === undefined || replaced.has(entry.id) || seen.has(entry.id)) return []
    seen.add(entry.id)
    return claimsOf(entry.declaration)
  })
}
