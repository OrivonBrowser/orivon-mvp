// Takes the standards that Orivon turned off out of the live registry, so the code each defined stops being answerable now,
// not at the next start (a start does not put a standard back whose row is off: `restore-standards.ts`).
import type { LiveRegistry } from '../standards/live-registry.js'
import type { IntegrationsService } from './integrations-service.js'

export interface RevokedStandardsDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'revocationOf'>
  readonly registry: Pick<LiveRegistry, 'uninstall'>
}

/** The ids of the integrations whose standard was taken out. A standard that was not held is not counted. */
export function uninstallRevokedStandards (deps: RevokedStandardsDeps): readonly string[] {
  const removed: string[] = []
  for (const entry of deps.integrations.entries()) {
    const { declaration, origin } = entry
    if (entry.builtIn || declaration?.type !== 'standard' || origin === undefined || deps.integrations.revocationOf(entry) === undefined) continue
    if (deps.registry.uninstall(declaration.code, { official: false, host: origin }) && !removed.includes(entry.id)) removed.push(entry.id)
  }
  return removed
}
