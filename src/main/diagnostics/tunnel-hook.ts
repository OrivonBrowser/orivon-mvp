// How a report reads where the tunnels stand, without importing the folders that know: src/main/networks/ fills the reader once, when it is built. Before that, and in a unit test, there is
// nothing to read.
import type { TunnelReading } from './diagnostics-facts.js'

let reader: () => readonly TunnelReading[] = () => []

export function setTunnelReader (next: typeof reader): void {
  reader = next
}

/** The tunnels as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read the tunnels is still a report. */
export function tunnelReadings (): readonly TunnelReading[] {
  try {
    return reader()
  } catch {
    return []
  }
}
