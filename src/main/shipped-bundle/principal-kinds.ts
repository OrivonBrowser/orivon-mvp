// The capability kinds a shipped integration's principal holds in the broker's one grant ledger, as an installed integration's do: its principal is registered
// from the declaration the browser ships, and each kind whose row its record holds on is granted over exactly the patterns the declaration names. Read at every start,
// after the record is seeded, so a kind the person turned off in its record stays off and the sockets of the integration are checked against what it holds.
import type { PrincipalBroker } from '../integrations/principal-grants.js'
import { acceptedKinds, grantAtInstall } from '../integrations/principal-grants.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { ShippedGrantTarget } from './grants.js'

export interface ShippedKindsDeps {
  readonly integrations: Pick<IntegrationsService, 'grants'>
  readonly broker: PrincipalBroker
  readonly log: (message: string) => void
}

/** Grants each shipped principal of `list` its accepted kinds; one that cannot be granted is noted and holds none, which refuses every socket it opens. */
export async function grantShippedKinds (list: readonly ShippedGrantTarget[], { integrations, broker, log }: ShippedKindsDeps): Promise<void> {
  for (const { declaration, principal, name } of list) {
    const record = integrations.grants.get(principal)
    if (record === undefined) continue
    try {
      await grantAtInstall(broker, principal, declaration, record.version ?? '0.0.0', acceptedKinds(declaration, record.grants))
    } catch (error) {
      log(`[${name}] the kinds it may use were not granted: ${String(error)}`)
    }
  }
}
