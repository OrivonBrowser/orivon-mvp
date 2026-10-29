// Puts back, at each start, the standards the person's installed integrations define, whether the integration is on or off, except one Orivon has turned off (a standard is a definition, and install defines it whatever the switch says): the live registry begins with the official
// modules only, and the module of each installed standard is read again from the site's bundle held for it, from the file its
// pinned declaration names and hashes.
import { createHash } from 'node:crypto'
import { validateModule } from '../../standards/validate-module.js'
import type { LiveRegistry } from '../standards/live-registry.js'
import { MAX_MODULE_BYTES } from './conformance-at-install.js'
import type { IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'

export interface RestoreDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'revocationOf'>
  readonly bundles: Pick<IntegrationBundles, 'readFile'>
  readonly registry: Pick<LiveRegistry, 'install'>
  readonly log?: (message: string) => void
}

/** The ids of the standards put back. One that cannot be (its file is gone or is not the declared one) is left out and logged, never raised. */
export async function restoreInstalledStandards (deps: RestoreDeps): Promise<readonly string[]> {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  const restored: string[] = []
  for (const entry of deps.integrations.entries()) {
    const { declaration, origin } = entry
    if (entry.builtIn || origin === undefined || declaration?.type !== 'standard' || restored.includes(entry.id)) continue
    const turnedOff = deps.integrations.revocationOf(entry)
    if (turnedOff !== undefined) {
      log(`[integrations] the standard of ${entry.id} was not put back: Orivon turned it off (${turnedOff})`)
      continue
    }
    try {
      const bytes = await deps.bundles.readFile(origin, declaration.module)
      if (bytes === undefined || bytes.byteLength > MAX_MODULE_BYTES) throw new Error(`${declaration.module} is not among the files held for ${origin}`)
      if (createHash('sha256').update(bytes).digest('hex') !== declaration.hash) throw new Error(`${declaration.module} is not the file the standard declared`)
      const checked = validateModule(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
      if (!checked.ok) throw new Error(checked.errors[0] ?? 'it is not a module')
      if (checked.module.code !== declaration.code) throw new Error(`${declaration.module} defines ${checked.module.code}`)
      const installed = deps.registry.install(checked.module, { official: false, host: origin })
      if (!installed.ok) throw new Error(installed.errors[0] ?? 'it cannot be added')
      restored.push(entry.id)
    } catch (error) {
      log(`[integrations] the standard of ${entry.id} was not put back: ${String(error)}`)
    }
  }
  return restored
}
