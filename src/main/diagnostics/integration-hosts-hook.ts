// How a report reads the hosts integrations run in, without importing the integration host folder: src/main/integration-host/
// fills the reader once, when its pool is made. Before that, and in a unit test, there are no hosts.
import type { IntegrationHostsReading } from './diagnostics-facts.js'
import { forgetOwedReading } from './forget-owed-hook.js'
import { nativeReading } from '../native/report.js'

/** What the pool of hosts says of itself: what the browser still owes them is read apart (`forget-owed-hook.ts`) and joined in `integrationHostsReading`. */
type PoolReading = Omit<IntegrationHostsReading, 'owes'>

const NONE: PoolReading = { hosts: [] }

let reader: () => PoolReading = () => NONE

export function setIntegrationHostsReader (next: typeof reader): void {
  reader = next
}

/** The hosts as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read them is still a report. */
export function integrationHostsReading (): IntegrationHostsReading {
  try {
    return { ...reader(), owes: forgetOwedReading(), programs: nativeReading() }
  } catch {
    return { ...NONE, owes: forgetOwedReading() }
  }
}
