// How a report reads what announcing and naming did, without importing them: src/main/announce/ fills the reader once, when the announcer is
// installed. Before that, and in a unit test, nothing has been announced and no relay is set.
import type { PublishingReading } from './diagnostics-facts.js'

const NOTHING: PublishingReading = { relaySet: false, announces: {}, withdrawals: {}, keys: {}, names: {}, lists: {}, verdicts: {}, sheet: {} }

let reader: () => PublishingReading = () => NOTHING

export function setPublishingReader (next: typeof reader): void {
  reader = next
}

/** The announcing as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read it is still a report. */
export function publishingReading (): PublishingReading {
  try {
    return reader()
  } catch {
    return NOTHING
  }
}
