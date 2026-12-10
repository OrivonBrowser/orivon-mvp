// How a report reads what announcing and naming did, without importing them: src/main/announce/ fills the reader once, when publishing is
// installed. Before that, and in a unit test, nothing has been announced and no relay is set. What the person's pinning service was asked is read the
// same way through `pinning-hook.ts` and joined here, since a report states it as part of publishing.
import type { PublishingReading } from './diagnostics-facts.js'
import { pinningReading } from './pinning-hook.js'

type Announced = Omit<PublishingReading, 'pinning'>

const NOTHING: Announced = {
  relaySet: false,
  reach: { portOpening: false, mapping: 'off', via: 'none', fellBack: 'none' }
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
