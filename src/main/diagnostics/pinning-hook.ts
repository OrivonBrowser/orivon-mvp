// How a report reads what the person's pinning service was asked, without importing it: the IPFS package (src/packages/ipfs/) fills the reader once, when the service is
// installed. Before that, and in a unit test, no service is set and nothing was asked.
import type { PinningReading } from './publishing-stated.js'

const NOTHING: PinningReading = { serviceSet: false, keeps: {}, releases: {}, checks: {} }

let reader: () => PinningReading = () => NOTHING

export function setPinningReader (next: typeof reader): void {
  reader = next
}

let refresher: () => Promise<void> = async () => {}

/** What asks the service whether one is set, which no counted answer tells (a person may set one on the package's page between two asks): set once by the IPFS package. */
export function setPinningRefresh (next: typeof refresher): void {
  refresher = next
}

/** Brings the reading of whether a service is set up to date; it never rejects, so a report that cannot is still a report. */
export async function refreshPinningReading (): Promise<void> {
  try {
    await refresher()
  } catch { /* the reading keeps what it last held */ }
}

/** The pinning service as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read it is still a report. */
export function pinningReading (): PinningReading {
  try {
    return reader()
  } catch {
    return NOTHING
  }
}
