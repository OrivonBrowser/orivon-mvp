// How a report reads the hosts integrations run in and what they cost, without importing the integration host folder: src/main/integration-host/
// fills the reader once, when its pool is made. Before that, and in a unit test, there are no hosts.
import type { IntegrationHostsReading } from './diagnostics-facts.js'

const NONE: IntegrationHostsReading = { pools: { background: { budgetMb: 0, usedMb: 0, hosts: [] }, 'on-demand': { budgetMb: 0, usedMb: 0, hosts: [] } } }

let reader: () => IntegrationHostsReading = () => NONE

export function setIntegrationHostsReader (next: typeof reader): void {
  reader = next
}

/** The hosts as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read them is still a report. */
export function integrationHostsReading (): IntegrationHostsReading {
  try {
    return reader()
  } catch {
    return NONE
  }
}
