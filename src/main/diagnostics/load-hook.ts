// How a report reads the last loads of a name that ended, without importing the loading screen's store: src/main/verifier/ fills the reader once, when
// the verifier is built. Before that, and in a unit test, there is nothing to read.
import type { LoadReading } from './diagnostics-facts.js'

let reader: () => readonly LoadReading[] = () => []

export function setLoadReader (next: typeof reader): void {
  reader = next
}

/** The last loads of a name that ended, in a report's words and newest first, for the `diagnostics` block. It never throws: a report that cannot read them is still a report. */
export function loadReadings (): readonly LoadReading[] {
  try {
    return reader()
  } catch {
    return []
  }
}
