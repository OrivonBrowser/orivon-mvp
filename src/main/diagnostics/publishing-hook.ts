// How a report reads what announcing and naming did, without importing them: src/main/announce/ fills the reader once, when the announcer is
// installed. Before that, and in a unit test, nothing has been announced and no relay is set.
import type { PublishingReading } from './diagnostics-facts.js'

const NOTHING: PublishingReading = {
  relaySet: false,
  announces: {},
  withdrawals: {},
  keys: {},
  names: {},
  lists: {},
  verdicts: {},
  sheet: {},
  keeping: { announcing: 'on', keyStorage: 'unused', nodeKeys: 'unknown', plainLeft: false, held: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok' },
  delete: {}
}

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
