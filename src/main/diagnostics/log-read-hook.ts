// How a report reads how the browser's reads of logs ended, without importing the standards folder: src/main/standards/ fills the reader once, when the
// providers are installed. Before that, and in a unit test, nothing was read.
import type { LogReads } from './diagnostics-facts.js'

const NONE: LogReads = {
  ethereum: { answered: 0, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 },
  gnosis: { answered: 0, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 }
}

let reader: () => LogReads = () => NONE

export function setLogReadReader (next: typeof reader): void {
  reader = next
}

/** The log reads' ends as of now, for the `browser` block of a report. It never throws: a report that cannot read them is still a report. */
export function logReadReading (): LogReads {
  try {
    return reader()
  } catch {
    return NONE
  }
}
