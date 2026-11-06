// How a report reads what the scans before publishing did, without importing the scan: src/main/publish-scan/ fills the reader once, when the
// gate is installed. Before that, and in a unit test, nothing has been scanned.
import type { PublishScanReading } from './diagnostics-facts.js'

const NOTHING: PublishScanReading = { scans: 0, files: 0, bytes: 0, clean: 0, blocked: 0, incomplete: 0, notScanned: {}, findings: {}, answers: {} }

let reader: () => PublishScanReading = () => NOTHING

export function setPublishScanReader (next: typeof reader): void {
  reader = next
}

/** The scans as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read them is still a report. */
export function publishScanReading (): PublishScanReading {
  try {
    return reader()
  } catch {
    return NOTHING
  }
}
