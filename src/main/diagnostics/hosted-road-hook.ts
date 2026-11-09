// How a report reads what the hosted roads refused, without importing the route folder: src/main/route/ fills the reader once, when the first hosted road is
// installed. Before that, and in a unit test, nothing was refused.
import type { HostedRoadsReading } from './diagnostics-facts.js'

const NOTHING: HostedRoadsReading = { models: {}, 'sign-in': {}, pinning: {} }

let reader: () => HostedRoadsReading = () => NOTHING

export function setHostedRoadReader (next: typeof reader): void {
  reader = next
}

/** The refusals as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read them is still a report. */
export function hostedRoadsReading (): HostedRoadsReading {
  try {
    return reader()
  } catch {
    return NOTHING
  }
}
