// How a report reads the pages the browser read for integrations, without importing the standards folder: src/main/standards/ fills the reader once, when the
// reader is installed. Before that, and in a unit test, there is nothing to read.
import type { WebFetchReading } from './diagnostics-facts.js'

const NOTHING: WebFetchReading = { answers: { allowed: 0, unreadable: 0, blocked: false, refusedAll: 0 }, reads: [], roads: {} }

let reader: () => WebFetchReading = () => NOTHING

export function setWebFetchReader (next: typeof reader): void {
  reader = next
}

/** The pages read as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read them is still a report. */
export function webFetchReading (): WebFetchReading {
  try {
    return reader()
  } catch {
    return NOTHING
  }
}
