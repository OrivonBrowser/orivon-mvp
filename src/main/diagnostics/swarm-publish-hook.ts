// How a report reads what publishing to Swarm did, without importing it: src/packages/swarm/main/publishing/ fills the reader once, when the publisher is
// installed. Before that, and in a unit test, nothing has been published.
import type { SwarmPublishingReading } from './publishing-stated.js'

const NOTHING: SwarmPublishingReading = { uploads: {}, feedCreates: {}, feedUpdates: {}, verdicts: {}, sheet: {}, keys: {}, indexes: {}, ownNode: { chosen: 'builtin', lastCheck: 'never', checks: {}, uploads: {}, feedCreates: {}, feedUpdates: {}, readBacks: {}, cancelled: {} } }

let reader: () => SwarmPublishingReading = () => NOTHING

export function setSwarmPublishReader (next: typeof reader): void {
  reader = next
}

/** The Swarm publishing as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read it is still a report. */
export function swarmPublishingReading (): SwarmPublishingReading {
  try {
    return reader()
  } catch {
    return NOTHING
  }
}
