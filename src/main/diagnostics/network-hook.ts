// How a report reads where the nodes Orivon runs stand, without importing the networks folder: src/main/networks/
// fills the reader once, when it is built. Before that, and in a unit test, there is nothing to read.
import type { NetworkReading } from './diagnostics-facts.js'

let reader: () => readonly NetworkReading[] = () => []

export function setNetworkReader (next: typeof reader): void {
  reader = next
}

/** The nodes' state as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read the nodes is still a report. */
export function networkReadings (): readonly NetworkReading[] {
  try {
    return reader()
  } catch {
    return []
  }
}
