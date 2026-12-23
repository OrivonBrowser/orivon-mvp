// The one door core uses to reach the Nym package's main side: it keeps the level of privacy for private windows and carries what an earlier
// version kept. It passes on the package's packet listing (`../listing.ts`). Nothing else under src/packages/nym/ is imported from outside it
// but that listing, which the build's list of packets reads in plain Node.
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { setPrivateWindows, setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationsService } from '../../../main/integrations/integrations-service.js'
import { readBuiltInChoicesIfPresent } from '../../../main/integrations/registry-store.js'
import { lendHostReport, lendHostValues } from '../../../main/integration-host/host-offer-hook.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { NYM_ID } from '../declaration.js'
import { NYM_PACKET } from '../listing.js'
import { EARLIER_SETTING, PRIVACY_KEY } from '../settings.js'
import { EARLIER_ROW, carryEarlierNym } from './carry.js'
import type { CarryDeps } from './carry.js'
import { createPreference } from './preference-file.js'
import type { PreferenceInputs } from './preference-file.js'

export { NYM_PACKET }

/** What the carry reads and writes, as the start of the browser gives it. */
export interface NymInputs {
  readonly isPrivate: boolean
  readonly folder: string
  readonly settings: CarryDeps['settings']
  readonly say: (line: string) => void
  /** The registry, once it has started. */
  readonly registry: () => Pick<IntegrationsService, 'entries' | 'change'> | undefined
}

function carryDepsOf ({ folder, settings, say, registry }: NymInputs): CarryDeps {
  const principal = integrationPrincipal(originOf(NYM_PACKET), NYM_ID)
  const rows = (): readonly IntegrationEntry[] => (registry()?.entries() ?? []).filter((row) => row.principal === principal)
  return {
    settings,
    say,
    rows,
    switchOff: (row) => registry()?.change((entries) => setState(entries, row as IntegrationEntry, 'off')).ok === true,
    earlierPrivateWindows: () => readBuiltInChoicesIfPresent(folder)?.find((choice) => choice.id === EARLIER_ROW)?.privateWindows,
    keepOutOfPrivate: (row) => { registry()?.change((entries) => setPrivateWindows(entries, row.id, false)) }
  }
}

/** Lends the hidden page the level the profile's preference file holds, or an earlier version's setting until there is one, and keeps what the page tells of it. */
export function installNymPackage (inputs: PreferenceInputs & { readonly settings: Pick<CarryDeps['settings'], 'retiredValue'> }): void {
  const principal = integrationPrincipal(originOf(NYM_PACKET), NYM_ID)
  if (principal === null) return
  const preference = createPreference({ ...inputs, earlier: () => inputs.settings.retiredValue(EARLIER_SETTING) })
  lendHostValues(principal, (): Record<string, string> => {
    const level = preference.read()
    return level === undefined ? {} : { [PRIVACY_KEY]: level }
  })
  lendHostReport(principal, (report) => { preference.keep(report[PRIVACY_KEY]) })
}

/** Carries what an earlier version kept of Nym into the package's rows, once the standards install has put them there. */
export function carryNym (inputs: NymInputs): void {
  if (!inputs.isPrivate) carryEarlierNym(carryDepsOf(inputs))
}
