// How a report reads what announcing and naming did, without importing them: src/main/announce/ fills the reader once, when the announcer is
// installed. Before that, and in a unit test, nothing has been announced and no relay is set. What the person's pinning service was asked is read the
// same way through `pinning-hook.ts` and joined here, since a report states it as part of publishing.
import type { PublishingReading } from './diagnostics-facts.js'
import { pinningReading } from './pinning-hook.js'
import { NO_PUNCH } from './publishing-stated.js'

type Announced = Omit<PublishingReading, 'pinning'>

const NOTHING: Announced = {
  relaySet: false,
  reach: { portOpening: false, mapping: 'off', reach: 'unknown', reason: 'none', via: 'none', fellBack: 'none' },
  announces: {},
  withdrawals: {},
  keys: {},
  names: {},
  lists: {},
  puts: {},
  kept: { names: 0, sites: 0 },
  verdicts: {},
  sheet: {},
  keeping: { announcing: 'on', keyStorage: 'unused', nodeKeys: 'unknown', plainLeft: false, held: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok', punch: NO_PUNCH },
  delete: {}
}

let reader: () => Announced = () => NOTHING

export function setPublishingReader (next: typeof reader): void {
  reader = next
}

/** The announcing as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read it is still a report. */
export function publishingReading (): PublishingReading {
  try {
    return { ...reader(), pinning: pinningReading() }
  } catch {
    return { ...NOTHING, pinning: pinningReading() }
  }
}
