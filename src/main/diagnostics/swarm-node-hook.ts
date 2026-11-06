// How a report reads the Swarm node's chain and key, without importing the verifier folder: src/main/verifier/ fills the reader once, when the secret
// store is known. Before that, and in a unit test, there is nothing to read.
import type { SwarmNodeReading } from './diagnostics-facts.js'

const NOTHING: SwarmNodeReading = { chainConfigured: false, key: 'unused', plainLeft: false, chainCalls: {}, broadcasts: { allowed: 0, refused: {} }, storage: { purchases: {}, batch: 'none' } }

let reader: () => SwarmNodeReading = () => NOTHING

export function setSwarmNodeReader (next: typeof reader): void {
  reader = next
}

/** The node's chain and key as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read them is still a report. */
export function swarmNodeReading (): SwarmNodeReading {
  try {
    return reader()
  } catch {
    return NOTHING
  }
}
