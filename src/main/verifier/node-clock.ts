// The lead the local nodes' wall clocks carry: how far this computer's clock is behind the true time, in ms, negative
// when ahead. The verifier's subsystem sets it, only from a measurement three operators agree on, because a node's own
// TLS judges certificate dates by this clock; the node controllers hand it to their processes. No `electron` import.

let lead = 0
const listeners = new Set<() => void>()

export function nodeClockLead (): number {
  return lead
}

export function setNodeClockLead (ms: number): void {
  if (ms === lead) return
  lead = ms
  for (const listener of [...listeners]) listener()
}

/** Called when the lead changes; returns the unsubscribe. */
export function onNodeClockLead (listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
