// Packet rows that a test build adds switched off: `ORIVON_TEST_ROWS_OFF` names the packages (`orivon.<name>`, separated by commas), and a start that adds one of their packets
// turns its rows off before the first window, so a spec starts a profile without that package answering (a spec that must not reach the network names the package whose
// node would). Read only where the compiled-in flag the developer grant uses is set: scripts/guards/dev-grant-absent.mjs looks for its name in an ordinary build. Only a packet this
// start added is switched, so a row the person turned on later is never turned off again.
import { RESERVED_PACKAGE_PREFIX } from '../../integrations/package-name.js'
import { setState } from '../../integrations/registry-edit.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { ListedSite } from './listed.js'
import type { PreinstallResult } from './run.js'
import { originOf } from '../integrations/install-entry-points.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The package names, with their `orivon.` prefix, that a test build asks to start off. */
export function testRowsOff (env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> {
  if (!SEAM_ENABLED) return new Set()
  return new Set((env['ORIVON_TEST_ROWS_OFF'] ?? '').split(',').map((name) => name.trim()).filter((name) => name !== ''))
}

/** Switches off the rows of each packet in `results` that this start added and that a test build names. Returns the origins it switched. */
export function switchOffNamed (results: readonly PreinstallResult[], packets: readonly ListedSite[], service: Pick<IntegrationsService, 'entries' | 'change'>, named: ReadonlySet<string> = testRowsOff()): readonly string[] {
  const switched: string[] = []
  if (named.size === 0) return switched
  for (const { site } of packets) {
    if (!named.has(`${RESERVED_PACKAGE_PREFIX}${site.folder}`)) continue
    let origin: string
    try {
      origin = originOf(site)
    } catch {
      continue
    }
    if (results.find((result) => result.origin === origin)?.outcome !== 'installed') continue
    const rows = service.entries().filter((entry) => entry.origin === origin && !entry.builtIn)
    if (rows.length > 0 && rows.every((row) => service.change((entries) => setState(entries, { id: row.id, key: row.key }, 'off')).ok)) switched.push(origin)
  }
  return switched
}
