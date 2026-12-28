// How a report reads what the Web3 Score providers said of each integration, without importing the integrations folder:
// src/main/pages/ fills the reader once, when it is built. Before that, and in a unit test, there is nothing to read.
import type { IntegrationScoreReading } from './diagnostics-facts.js'

let reader: () => readonly IntegrationScoreReading[] = () => []

export function setIntegrationScoreReader (next: typeof reader): void {
  reader = next
}

/** The integrations' verdicts as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read them is still a report. */
export function integrationScoreReadings (): readonly IntegrationScoreReading[] {
  try {
    return reader()
  } catch {
    return []
  }
}
