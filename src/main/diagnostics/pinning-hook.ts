// How a report reads what the person's pinning service was asked, without importing it: the IPFS package (src/packages/ipfs/) fills the reader once, when the service is
// installed. Before that, and in a unit test, no service is set and nothing was asked.
import type { PinningReading } from './publishing-stated.js'

const NOTHING: PinningReading = { serviceSet: false, keeps: {}, releases: {}, checks: {}, setups: {} }

let reader: () => PinningReading = () => NOTHING

export function setPinningReader (next: typeof reader): void {
  reader = next
}

/** The pinning service as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read it is still a report. */
export function pinningReading (): PinningReading {
  try {
    return reader()
  } catch {
    return NOTHING
  }
}
