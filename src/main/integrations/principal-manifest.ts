// The manifest an integration's principal is registered with, and the registration of every installed principal at a start. The
// broker reads a principal's declared limits (quota, socket allowance, the curves an `id` may use) from its registered manifest, and
// restores its persisted grants against it, so the manifest is built from one thing only: the declaration the person was asked about.
// Never the site's current manifest, and never anything a frame sends.
import type { Broker } from '../../broker/broker-contracts.js'
import type { Integration, Manifest } from '../../contracts/index.js'
import type { IntegrationsService } from './integrations-service.js'

/** Whether `declaration` lists capabilities: a declaration that lists none is never registered, since it can hold no grant a manifest would bound. */
export const declaresCapabilities = (declaration: Integration): boolean => declaration.capabilities !== undefined

/**
 * The manifest of the principal of `declaration`: its `capabilities` and the `version` of the site manifest it was installed from. The
 * other members name the integration and play no part in what the broker checks.
 */
export function principalManifest (declaration: Integration, version: string): Manifest {
  return { orivonApiVersion: 0, id: declaration.id, name: declaration.name, version, entry: '', capabilities: declaration.capabilities ?? {} }
}

/** What a start needs to register the principals that are installed. */
export interface PrincipalRegistry {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants'>
  readonly broker: Pick<Broker, 'registerApp'>
  /** Principals left unregistered for this run (`recheckInstalledRules`): each provides a code the browser holds no definition of. */
  readonly skip?: ReadonlySet<string>
  /** Awaited after each registration, for a caller that must give the loop up between them. */
  readonly between?: () => Promise<void>
}

/**
 * Registers each installed principal that declares capabilities from the declaration its row holds and the version its record holds, so that
 * its persisted grants come back here and nowhere else, checked against what the declaration lists. Browser rows hold no principal and are
 * left. A principal that cannot be registered is noted and left unregistered, which holds no grant. Answers how many were registered.
 */
export async function registerInstalledPrincipals ({ integrations, broker, skip, between }: PrincipalRegistry): Promise<number> {
  const seen = new Set<string>()
  let registered = 0
  for (const row of integrations.entries()) {
    if (row.builtIn || row.principal === undefined || row.declaration === undefined || seen.has(row.principal) || skip?.has(row.principal) === true) continue
    seen.add(row.principal)
    const record = integrations.grants.get(row.principal)
    if (record === undefined || !declaresCapabilities(row.declaration)) continue
    try {
      await broker.registerApp(row.principal, principalManifest(row.declaration, record.version ?? '0.0.0'))
      registered += 1
    } catch (error) {
      console.warn(`[integrations] ${row.principal} was not registered with the broker: ${String(error)}`)
    }
    await between?.()
  }
  return registered
}
